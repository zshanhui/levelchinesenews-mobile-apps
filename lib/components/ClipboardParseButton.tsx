import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  clipboardArticleUrlLabel,
  extractSupportedArticleUrl,
} from '../clipboardArticleUrl';

const DISMISS_DRAG_PX = 28;
const DISMISS_VY = 0.45;

const dismissListeners = new Set<() => void>();

/** Hide the floating parse offer for the URL it is currently showing. */
export function dismissClipboardParseOffer() {
  dismissListeners.forEach((listener) => listener());
}

/**
 * Offers a one-tap parse when the clipboard holds a supported article URL.
 * Shown above every screen. Hidden again for that same URL after it is used.
 */
export function ClipboardParseButton() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [offerUrl, setOfferUrl] = useState<string | null>(null);
  const offerUrlRef = useRef<string | null>(null);
  const consumedUrlRef = useRef<string | null>(null);
  const refreshGenRef = useRef(0);
  const translateY = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const styles = buttonStyles;

  const refresh = useCallback(async () => {
    const gen = ++refreshGenRef.current;
    try {
      const text = await Clipboard.getStringAsync();
      if (gen !== refreshGenRef.current) return;
      const url = extractSupportedArticleUrl(text);
      if (!url || url === consumedUrlRef.current) {
        setOfferUrl(null);
        return;
      }
      setOfferUrl(url);
    } catch {
      if (gen === refreshGenRef.current) setOfferUrl(null);
    }
  }, []);

  useEffect(() => {
    offerUrlRef.current = offerUrl;
    translateY.setValue(0);
    opacity.setValue(1);
  }, [offerUrl, opacity, translateY]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          g.dy < -8 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderMove: (_, g) => {
          const y = Math.min(0, g.dy);
          translateY.setValue(y);
          opacity.setValue(Math.max(0.15, 1 + y / 72));
        },
        onPanResponderRelease: (_, g) => {
          const dismiss =
            g.dy < -DISMISS_DRAG_PX ||
            (g.vy < -DISMISS_VY && g.dy < -12);
          if (!dismiss) {
            Animated.parallel([
              Animated.spring(translateY, {
                toValue: 0,
                useNativeDriver: true,
                friction: 7,
                tension: 80,
              }),
              Animated.spring(opacity, {
                toValue: 1,
                useNativeDriver: true,
                friction: 7,
                tension: 80,
              }),
            ]).start();
            return;
          }
          Animated.parallel([
            Animated.timing(translateY, {
              toValue: -72,
              duration: 160,
              useNativeDriver: true,
            }),
            Animated.timing(opacity, {
              toValue: 0,
              duration: 160,
              useNativeDriver: true,
            }),
          ]).start(() => {
            dismissClipboardParseOffer();
          });
        },
        onPanResponderTerminate: () => {
          translateY.setValue(0);
          opacity.setValue(1);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [opacity, translateY],
  );

  useEffect(() => {
    const dismiss = () => {
      refreshGenRef.current += 1;
      const current = offerUrlRef.current;
      if (current) consumedUrlRef.current = current;
      setOfferUrl(null);
    };
    dismissListeners.add(dismiss);
    return () => {
      dismissListeners.delete(dismiss);
    };
  }, []);

  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  if (!offerUrl) return null;

  return (
    <View pointerEvents="box-none" style={[styles.host, { top: insets.top + 52 }]}>
      <Animated.View
        {...panResponder.panHandlers}
        style={{ transform: [{ translateY }], opacity }}
      >
      <Pressable
        onPress={() => {
          const url = offerUrl;
          void Haptics.selectionAsync().catch(() => {});
          consumedUrlRef.current = url;
          setOfferUrl(null);
          router.navigate({ pathname: '/create', params: { parseUrl: url } });
        }}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
        accessibilityRole="button"
        accessibilityLabel={`Parse from clipboard, ${offerUrl}`}
      >
        <Text style={styles.title}>Parse from clipboard</Text>
        <View style={styles.urlRow}>
          <Text style={[styles.label, { maxWidth: width - 120 }]} numberOfLines={1}>
            {clipboardArticleUrlLabel(offerUrl)}
          </Text>
          <Ionicons
            name="cloud-download-outline"
            size={16}
            color="#fff"
            style={styles.icon}
          />
        </View>
      </Pressable>
      </Animated.View>
    </View>
  );
}

const buttonStyles = StyleSheet.create({
    host: {
      position: 'absolute',
      left: 0,
      right: 0,
      zIndex: 50,
      elevation: 50,
      alignItems: 'center',
      paddingHorizontal: 16,
    },
    button: {
      alignItems: 'stretch',
      maxWidth: '100%',
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 13,
      backgroundColor: 'rgba(0, 0, 0, 0.72)',
    },
    buttonPressed: {
      backgroundColor: 'rgba(0, 0, 0, 0.88)',
    },
    title: {
      fontSize: 12,
      lineHeight: 16,
      fontWeight: '600',
      color: '#fff',
    },
    urlRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 2,
    },
    icon: {
      marginLeft: 'auto',
    },
    label: {
      flexShrink: 1,
      fontSize: 13,
      lineHeight: 18,
      color: '#fff',
    },
  });
