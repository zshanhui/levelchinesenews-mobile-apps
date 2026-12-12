import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import {
  apiWriteUrl,
  envConfig,
  getUserFriendlyErrorMessage,
  postWithTimeout,
} from '../lib/api';
import { isSupportedArticleUrl } from '../lib/clipboardArticleUrl';
import { SCRAPE_POST_TIMEOUT_MS } from '../lib/constants';
import { useTranslation } from '../lib/i18n';
import { upsertSavedArticle } from '../lib/savedArticlesDb';
import { useTheme } from '../lib/ThemeContext';
import type { Theme } from '../lib/theme';
import type { ScrapeResponse } from '../lib/types';

/**
 * In-app browser for the four supported media frontpages (Parse screen chips).
 *
 * Passive handoff: the user browses normally. Once the current URL matches one
 * of the scrapers' article patterns a floating CTA appears; parsing runs in the
 * background so the user can keep reading/browsing, and the CTA flips to
 * "Read in LCN" when the article is ready.
 */
type ParseEntry =
  | { status: 'parsing' }
  | { status: 'done'; articleId: string }
  | { status: 'error'; message: string };

const DEFAULT_URL = 'https://www.zaobao.com';
/** If a page has not finished loading by now, stop waiting and offer a way out. */
const LOAD_STALL_MS = 18_000;
/** Posted by the injected probe once real page content exists. */
const READY_MESSAGE = 'lcn-webview-ready';
/** Chromium's own network-error page is not real content; never report ready for it. */
const READY_PROBE_JS = `
(function () {
  try {
    var body = document.body;
    if (!body) return true;
    if (document.getElementById('main-frame-error')) return true;
    var text = (body.innerText || '').slice(0, 600);
    if (text.indexOf('net::ERR') !== -1) return true;
    if (!text.trim() && !document.querySelector('img,canvas,video,iframe')) return true;
    window.ReactNativeWebView.postMessage('${READY_MESSAGE}');
  } catch (e) {}
  return true;
})();
true;`;

export default function BrowserScreen() {
  const params = useLocalSearchParams<{ url?: string | string[] }>();
  const startUrl = useMemo(() => {
    const raw = Array.isArray(params.url) ? params.url[0] : params.url;
    return raw?.trim() || DEFAULT_URL;
  }, [params.url]);

  const { theme } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(theme, insets.bottom), [theme, insets.bottom]);

  const webRef = useRef<WebView>(null);
  const [currentUrl, setCurrentUrl] = useState(startUrl);
  const [canGoBack, setCanGoBack] = useState(false);
  const [progress, setProgress] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [stalled, setStalled] = useState(false);
  const loadedRef = useRef(false);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [parses, setParses] = useState<Record<string, ParseEntry>>({});

  const canGoBackRef = useRef(canGoBack);
  canGoBackRef.current = canGoBack;

  const clearStallTimer = useCallback(() => {
    if (stallTimer.current) {
      clearTimeout(stallTimer.current);
      stallTimer.current = null;
    }
  }, []);

  /**
   * Chromium can hang indefinitely on a filtered connection. Arm the watchdog
   * per navigation, but never extend an already-running one: Chromium re-issues
   * onLoadStart while retrying, which would otherwise postpone it forever.
   */
  const armStallTimer = useCallback(() => {
    if (stallTimer.current) return;
    loadedRef.current = false;
    stallTimer.current = setTimeout(() => {
      stallTimer.current = null;
      if (!loadedRef.current) setStalled(true);
    }, LOAD_STALL_MS);
  }, []);

  useEffect(() => {
    // A blocked host can hang before the navigation ever commits, in which case
    // onLoadStart never fires — arm from mount so the watchdog always runs.
    armStallTimer();
    return () => clearStallTimer();
  }, [armStallTimer, clearStallTimer]);

  /** Android hardware back walks WebView history before leaving the screen. */
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBackRef.current) {
        webRef.current?.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  const parseArticle = useCallback(
    async (targetUrl: string) => {
      setParses((prev) => ({ ...prev, [targetUrl]: { status: 'parsing' } }));
      try {
        const result = await postWithTimeout<ScrapeResponse>(
          apiWriteUrl('/scrape'),
          { url: targetUrl },
          SCRAPE_POST_TIMEOUT_MS,
          envConfig.tempAdminAccessWriteKey
            ? { 'X-Admin-Key': envConfig.tempAdminAccessWriteKey }
            : undefined,
        );
        void upsertSavedArticle(result);
        setParses((prev) => ({
          ...prev,
          [targetUrl]: { status: 'done', articleId: result.id },
        }));
      } catch (err: unknown) {
        setParses((prev) => ({
          ...prev,
          [targetUrl]: {
            status: 'error',
            message: getUserFriendlyErrorMessage(err, t('somethingWentWrong')),
          },
        }));
      }
    },
    [t],
  );

  const onNavigationStateChange = useCallback((nav: WebViewNavigation) => {
    setCurrentUrl(nav.url);
    setCanGoBack(nav.canGoBack);
    // `injectedJavaScript` only runs on full document loads, so single-page-app
    // route changes (thepaper's mobile site) would never confirm readiness and
    // the stall watchdog would blank a perfectly good page. Ask the document
    // that is actually on screen instead.
    if (!nav.loading && /^https?:\/\//i.test(nav.url)) {
      setTimeout(() => webRef.current?.injectJavaScript(READY_PROBE_JS), 120);
    }
  }, []);

  /**
   * Keep the user in the app: only http(s) may load. Custom schemes
   * (`intent://`, `market://`, `mailto:`, `tel:`) would launch other apps,
   * so they are dropped instead of being handed off.
   */
  const onShouldStartLoadWithRequest = useCallback((request: WebViewNavigation) => {
    return /^https?:\/\//i.test(request.url);
  }, []);

  const siteLabel = useMemo(() => {
    try {
      return new URL(currentUrl).hostname.replace(/^www\./, '');
    } catch {
      return currentUrl;
    }
  }, [currentUrl]);

  const isArticlePage = isSupportedArticleUrl(currentUrl);
  const entry = parses[currentUrl];

  const handleBarPress = useCallback(() => {
    if (entry?.status === 'done') {
      router.push(`/article/${entry.articleId}`);
      return;
    }
    void parseArticle(currentUrl);
  }, [currentUrl, entry, parseArticle]);

  const renderCta = () => {
    if (!isArticlePage) return null;

    if (entry?.status === 'parsing') {
      return (
        <View style={[styles.cta, styles.ctaBusy]} accessibilityRole="progressbar">
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={styles.ctaBusyLabel}>{t('browserParsing')}</Text>
        </View>
      );
    }

    const done = entry?.status === 'done';
    const failed = entry?.status === 'error';
    const label = done
      ? t('browserReadInLcn')
      : failed
        ? t('browserRetryParse')
        : t('browserParseInLcn');

    return (
      <Pressable
        style={({ pressed }) => [styles.cta, pressed && styles.ctaPressed]}
        onPress={handleBarPress}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Ionicons
          name={done ? 'book' : failed ? 'refresh' : 'download-outline'}
          size={18}
          color="#FFFFFF"
        />
        <Text style={styles.ctaLabel}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <Pressable
          style={styles.headerButton}
          onPress={() => {
            if (canGoBack) {
              webRef.current?.goBack();
              return;
            }
            router.back();
          }}
          accessibilityRole="button"
          accessibilityLabel={canGoBack ? 'Back' : 'Close'}
          hitSlop={8}
        >
          <Ionicons
            name={canGoBack ? 'chevron-back' : 'close'}
            size={24}
            color={theme.text}
          />
        </Pressable>

        <Text style={styles.headerTitle} numberOfLines={1}>
          {siteLabel}
        </Text>

        <Pressable
          style={styles.headerButton}
          onPress={() => webRef.current?.reload()}
          accessibilityRole="button"
          accessibilityLabel="Reload"
          hitSlop={8}
        >
          <Ionicons name="refresh" size={20} color={theme.text} />
        </Pressable>

        {canGoBack ? (
          <Pressable
            style={styles.headerButton}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Close"
            hitSlop={8}
          >
            <Ionicons name="close" size={22} color={theme.text} />
          </Pressable>
        ) : null}

        {progress > 0 && progress < 1 ? (
          <View style={styles.progressTrack}>
            <View style={[styles.progressBar, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
        ) : null}
      </View>

      <View style={styles.webHost}>
        <WebView
          ref={webRef}
          source={{ uri: startUrl }}
          originWhitelist={['https://*', 'http://*']}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          onNavigationStateChange={onNavigationStateChange}
          onLoadProgress={({ nativeEvent }) => setProgress(nativeEvent.progress)}
          onMessage={({ nativeEvent }) => {
            if (nativeEvent.data !== READY_MESSAGE) return;
            loadedRef.current = true;
            clearStallTimer();
            setLoadError(null);
            setLoading(false);
            setStalled(false);
          }}
          injectedJavaScript={READY_PROBE_JS}
          onLoadStart={() => {
            setLoadError(null);
            setLoading(true);
            armStallTimer();
          }}
          onError={({ nativeEvent }) => {
            clearStallTimer();
            setLoading(false);
            setLoadError(nativeEvent.description || t('networkUnstableOrOff'));
          }}
          onHttpError={({ nativeEvent }) => {
            if (nativeEvent.statusCode >= 400) {
              clearStallTimer();
              setLoading(false);
              setLoadError(`${nativeEvent.statusCode}`);
            }
          }}
          setSupportMultipleWindows={false}
          javaScriptCanOpenWindowsAutomatically={false}
          allowsBackForwardNavigationGestures
          allowsInlineMediaPlayback
          webviewDebuggingEnabled={__DEV__}
          style={styles.webview}
        />

        {loading && !loadError && !stalled ? (
          <View style={styles.loadingOverlay} pointerEvents="none">
            <ActivityIndicator size="large" color={theme.accent} />
          </View>
        ) : null}

        {loadError || stalled ? (
          <View style={styles.errorOverlay}>
            <Ionicons name="cloud-offline-outline" size={48} color={theme.textMuted} />
            <Text style={styles.errorText}>
              {loadError ?? t('networkUnstableOrOff')}
            </Text>
            {/* Some networks block the WebView's traffic but allow the system
                browser (e.g. a VPN that only covers selected apps), so this is
                the primary way out when a page will not load. */}
            <Pressable
              style={styles.primaryButton}
              onPress={() => {
                void Linking.openURL(currentUrl).catch(() => {});
              }}
              accessibilityRole="button"
            >
              <Text style={styles.primaryButtonText}>{t('browserOpenInBrowser')}</Text>
            </Pressable>
            <Pressable
              style={styles.secondaryButton}
              onPress={() => {
                setLoadError(null);
                setStalled(false);
                setLoading(true);
                clearStallTimer();
                webRef.current?.reload();
              }}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryButtonText}>{t('retry')}</Text>
            </Pressable>
          </View>
        ) : null}

        {renderCta()}
      </View>
    </View>
  );
}

function createStyles(theme: Theme, bottomInset: number) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingBottom: 6,
      backgroundColor: theme.background,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.border,
    },
    headerButton: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: {
      flex: 1,
      fontSize: 15,
      fontWeight: '600',
      color: theme.text,
      textAlign: 'center',
    },
    progressTrack: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 2,
      backgroundColor: 'transparent',
    },
    progressBar: { height: 2, backgroundColor: theme.accent },
    webHost: { flex: 1 },
    webview: { flex: 1, backgroundColor: theme.background },
    errorOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      padding: 32,
      backgroundColor: theme.background,
    },
    loadingOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.background,
    },
    errorText: { color: theme.textMuted, textAlign: 'center', fontSize: 15 },
    primaryButton: {
      paddingHorizontal: 24,
      paddingVertical: 12,
      borderRadius: 8,
      backgroundColor: theme.accent,
    },
    primaryButtonText: { color: '#FFFFFF', fontWeight: '600', fontSize: 15 },
    secondaryButton: { paddingVertical: 8 },
    secondaryButtonText: {
      color: theme.textMuted,
      fontSize: 14,
      textDecorationLine: 'underline',
    },
    cta: {
      position: 'absolute',
      left: 16,
      right: 16,
      bottom: Math.max(bottomInset, 12) + 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 14,
      borderRadius: 28,
      backgroundColor: theme.accent,
      shadowColor: '#000',
      shadowOpacity: 0.22,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    ctaPressed: { opacity: 0.85 },
    ctaLabel: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
    ctaBusy: { backgroundColor: theme.surface },
    ctaBusyLabel: { color: theme.accent, fontSize: 16, fontWeight: '600' },
  });
}
