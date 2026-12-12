# In-app WebView for supported-site frontpages

Status: implemented on Android, verified on a connected device.
Branch: `deepseek41f-webview-exp`

| Commit | Contents |
| --- | --- |
| `5ab0d58` | Initial feature: browser screen, chip wiring, i18n, scrape timeout |
| `88da0b4` | Fix: single-page-app navigations wrongly showed the error overlay |
| `d04d0e6` | Raise the load-stall watchdog from 12s to 18s |

## What it does

Tapping a supported-site chip on the Parse screen (`zaobao`, `thepaper`,
`huanqiu`, `worldjournal`) opens that frontpage inside the app instead of
handing off to the system browser.

1. User browses the frontpage in-app.
2. Tapping an article keeps them in the WebView. Once the URL matches one of the
   scrapers' article patterns, a floating bar appears: **Parse in LCN**.
3. Tapping it starts the parse in the background — the user keeps browsing.
   The bar shows **Parsing…** meanwhile.
4. When the article is ready the bar becomes **Read in LCN**, which opens the
   native reader (segmented Chinese + pinyin).

## Files

| File | Change |
| --- | --- |
| `app/browser.tsx` | New, ~470 lines — the browser screen |
| `app/(tabs)/create.tsx` | Chips `router.push('/browser')` instead of `Linking.openURL` |
| `app/_layout.tsx` | Registers the `browser` stack screen |
| `lib/constants.ts` | Adds `SCRAPE_POST_TIMEOUT_MS = 15_000` |
| `lib/i18n/translations.ts` | 5 keys × 10 locales |

New i18n keys: `browserParseInLcn`, `browserReadInLcn`, `browserParsing`,
`browserRetryParse`, `browserOpenInBrowser`.

No config plugin, no `expo-build-properties`, no prebuild. `react-native-webview`
`13.15.0` is the exact Expo SDK 54 pin and autolinks.

## Behaviour and design notes

- **CTA trigger reuses `isSupportedArticleUrl()`** (`lib/clipboardArticleUrl.ts`)
  so there is no second set of URL rules to keep in sync with the scrapers.
- **Parse state is keyed by URL.** Starting a parse, returning to the frontpage,
  and coming back to that article already shows *Read in LCN* — no re-parse.
  Parsed articles are also saved via `upsertSavedArticle`, so they appear in
  My Articles.
- **Header**: back-through-history, reload, close. Android hardware back walks
  WebView history before leaving the screen.
- **Navigation is restricted to `http(s)`.** `intent://`, `market://`, `mailto:`
  and `tel:` are dropped rather than launching other apps. Popup windows are
  disabled (`setSupportMultipleWindows={false}` +
  `javaScriptCanOpenWindowsAutomatically={false}`).
- **The user is never left on a blank screen**: a spinner covers loading, an
  18s watchdog (`LOAD_STALL_MS`) catches hangs, and the error state leads with
  **Open in browser** (for networks that block the WebView but not the system
  browser) with **Retry** as the secondary action.
- `webviewDebuggingEnabled={__DEV__}` so `chrome://inspect` works in dev.

### How readiness is detected

`onError` does not fire for these failures on Android WebView, and Chromium's own
network-error page reports progress 1 — so neither is a usable signal. Instead an
injected probe posts `lcn-webview-ready` only when real content exists:

- it skips Chromium's error page by element (`#main-frame-error`) **and** by
  content (`net::ERR`, empty document);
- it runs via `injectedJavaScript` on document loads, and imperatively via
  `injectJavaScript` when navigation settles, so client-side route changes are
  covered too.

The watchdog is armed on mount and on `onLoadStart` (never extended by a
navigation already in flight) and cleared only by a ready message.

## Bugs found while testing on device

1. **Blank white screen while loading** — no spinner at all.
2. **Infinite hang, no timeout** — `onError` never fires for Android WebView
   network failures, and Chromium can hang indefinitely.
3. **Watchdog silently disabled itself** — Chromium re-issues `onLoadStart` while
   retrying, which kept re-arming the timer before it could fire.
4. **Chromium's error page counted as a successful load** (progress reaches 1),
   so the overlay never appeared for fast failures.
5. **False positive on single-page apps** — the reported worldjournal/thepaper
   bug. `thepaper`'s mobile site is an SPA: an article tap is a client-side route
   change, so no document load happens and `injectedJavaScript` never re-runs. The
   probe never reported ready and the watchdog covered a perfectly good page.
   Reloading worked because a reload *is* a document load. Fixed by probing the
   visible document when navigation settles.
6. **Watchdog never armed when a host hangs before the navigation commits** — no
   `onLoadStart`, so the spinner ran forever. Now armed on mount as well.

## Verified on device (Android)

- thepaper frontpage and SPA article tap — loads, no false overlay, CTA appears.
- zaobao frontpage, article tap, parse, and opening the native reader.
- Off-site links from a frontpage load without a false overlay.
- worldjournal (unreachable) — error state with Open in browser primary.
- `https://192.0.2.1` (guaranteed hang) — spinner at 16s, overlay at 22s,
  confirming the 18s watchdog.
- Open in browser hands off to the system browser (opened Brave).

## Not yet verified

- `huanqiu` end to end.
- The parse-failure path (`browserRetryParse`) — implemented, never triggered.
- iOS. Same code path (WKWebView); only `BackHandler` is Android-specific and it
  is guarded, but nothing has been run on a device.

## Environment notes

- **`android/build.gradle` is locally patched and gitignored** to use Aliyun Maven
  mirrors (`maven.aliyun.com`) plus `dl.google.com`, because this machine's DNS
  hijacks `repo.maven.apache.org`, `plugins.gradle.org` and `jitpack.io` to an
  unreachable fake-IP range. `npx expo prebuild --clean` regenerates the file and
  loses the patch, after which a native build fails on Maven Central.
- **Metro's file watcher died once** during development and silently ignored
  edits. The tell is `/tmp/lcn-build/metro.log` no longer updating; restart with
  `npx expo start --dev-client --clear`.
- **WebView traffic uses the app's own network path.** A VPN in per-app mode that
  covers the browser but not this app will let Brave load a site while the in-app
  WebView fails (this is what worldjournal looked like at first). This is
  environmental, not a code issue.

## Running it locally

```bash
cd react-native-apps-lcn
pnpm android        # native build + install to the connected device
pnpm start          # Metro only, after the first build
```

Native rebuild is required only when native dependencies change; everything in
this feature is JS.
