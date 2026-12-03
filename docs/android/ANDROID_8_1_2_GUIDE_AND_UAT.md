# NỐT — ANDROID-8.1.2 — Android Application Shell, Remote APK CI & Physical UAT Guide

- **Task ID:** `ANDROID-8.1.2`
- **Status:** `IMPLEMENTED_IN_WORKSPACE · GITHUB_SYNC_REQUIRED · REMOTE_APK_CI_READY · PHYSICAL_UAT_PENDING`
- **Architecture Decision:** `ADR-058` (`Thin Native Kotlin Shell + WebViewAssetLoader + Typed WebMessageListener + Future Media3 Playback`)
- **Application ID:** `com.losslessplayer.android`
- **Version:** `0.1.0-shell.8.1.2` (`versionCode: 1`, `minSdk: 26`, `targetSdk: 35`, `compileSdk: 35`)

---

## 1. Implementation Summary & Changed Files

### 1.1 Build Separation & Production CSP Hardening
- `vite.config.ts`
  - Exports `resolveWebCspPolicy(command, mode)` and configures `defineConfig(({ command, mode }) => ...)`.
  - `command === 'serve'` (Google AI Studio dev server on `0.0.0.0:3000`): retains development CSP (`'unsafe-inline'` in `script-src`, `ws:`/`wss:` in `connect-src`) for Vite runtime compatibility.
  - `command === 'build'`: switches to relative asset base (`base: './'`) and strict production CSP. For `--mode android`, injects:
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob: data:; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none';`
- `package.json`
  - Added `"build:web": "vite build"` and `"build:android:assets": "vite build --mode android && node scripts/prepare-android-assets.mjs"`.
  - Preserved `"build:electron": "electron-vite build && node scripts/verify-build.mjs"` and `"build": "npm run build:web && npm run build:electron"`.
- `scripts/prepare-android-assets.mjs` & `scripts/prepare-android-assets.d.mts`
  - Validates `dist/index.html` (`#root`, relative `./assets/` references, strict production CSP, zero `script-src ... 'unsafe-inline'` or dev-server `localhost` / `ws:` / `wss:` leaks) and cleanly copies `dist/` into `android/app/src/main/assets/dist/`.
- `.gitignore`
  - Ignores `android/.gradle/`, `android/build/`, `android/*/build/`, `android/local.properties`, `android/.idea/`, `android/.cxx/`, `android/app/src/main/assets/dist/`, `*.apk`, `*.aab` while keeping `android/gradle/wrapper/gradle-wrapper.properties` tracked.

### 1.2 Shared Runtime Boundary & Typed WebMessage Bridge
- `src/shared/types/platform.ts`
  - Defines `PlatformRuntimeKind` (`WINDOWS_ELECTRON`, `WEB_PREVIEW`, `ANDROID_NATIVE`), `ANDROID_BRIDGE_PROTOCOL_VERSION = 1`, `ANDROID_TRUSTED_ASSET_ORIGIN = 'https://appassets.androidplatform.net'`, typed bridge envelopes/events, `detectPlatformRuntimeFromGlobals()` (strictly bridge/API-presence based; never relies on `navigator.userAgent`), and `getDefaultCapabilitiesForRuntime()`.
- `src/renderer/src/env.d.ts`
  - Declares optional `window.notAndroidBridge`.
- `src/renderer/src/utils/android-bridge.ts`
  - Implements typed request/response correlation with 3000ms timeout, `16384`-character frame limit, allowlisted bridge methods (`ping`, `getRuntimeInfo`, `getPlatformCapabilities`, `getInsets`, `setBackState`, `notifyPlaybackUnavailable`), and native host event subscriptions (`insetsChanged`, `backPressed`, `appLifecycle`).
- `src/renderer/src/utils/platform-runtime.ts`
  - Singleton manager (`initializePlatformRuntime`, `usePlatformRuntime`, `refreshAndroidBridgePing`, `reportAndroidBackState`, `notifyAndroidPlaybackUnavailable`) and applies `--safe-area-{top,right,bottom,left}` CSS variables onto `document.documentElement`.
- Renderer runtime wiring:
  - `src/renderer/src/styles/index.css`: default `--safe-area-{top,right,bottom,left}: 0px`.
  - `src/renderer/src/app/App.tsx`: initializes runtime, skips Electron mini-player bridge on `ANDROID_NATIVE`, integrates Android back stack (`isQueueOpen` -> `now-playing` -> `uiStore.canGoBack()` -> OS back via `reportAndroidBackState`), and applies safe-area padding.
  - `src/renderer/src/stores/library-store.ts`: blocks browser `File` / blob import on `ANDROID_NATIVE` until `ANDROID-8.1.4` SAF/MediaStore indexing lands.
  - `src/renderer/src/stores/player-store.ts` & `src/renderer/src/stores/ui-store.ts`: enforces single-owner audio boundary on `ANDROID_NATIVE` (no HTML `<audio>` fallback playback; notifies bridge + displays honest user toast) until `ANDROID-8.1.3` Media3 lands.
  - `src/renderer/src/components/MiniPlayer.tsx`: hides `enter-desktop-mini-btn` when unsupported, adds bottom safe-area inset, and hides secondary controls below `sm:` (`640px`) while keeping `>= 640px` layouts unchanged.
  - `src/renderer/src/components/TopHeader.tsx`: runtime-aware subtitle (`Android Lossless Shell` / `Web Lossless Preview` / `Offline Windows Hi-Res Audio`).
  - `src/renderer/src/features/about/AboutSection.tsx`: displays Android shell metadata, pending Media3/SAF status, and a live **"Kiểm tra Bridge"** check button.

### 1.3 Thin Native Kotlin Android Shell (`/android/`)
- `android/settings.gradle.kts`, `android/build.gradle.kts` (`AGP 8.7.2`, `Kotlin 2.1.10`), `android/gradle.properties`, `android/gradle/wrapper/gradle-wrapper.properties` (Gradle `8.11.1` with official `distributionSha256Sum`).
- `android/app/build.gradle.kts`: `applicationId = "com.losslessplayer.android"`, `minSdk = 26`, `compileSdk = 35`, `targetSdk = 35`, `versionCode = 1`, `versionName = "0.1.0-shell.8.1.2"`, `androidx.webkit:webkit:1.12.1`, JUnit + `org.json:json`.
- `android/app/src/main/AndroidManifest.xml`: `android:allowBackup="false"`, `android:usesCleartextTraffic="false"`, zero `INTERNET` or storage permissions.
- `android/app/src/main/java/com/losslessplayer/android/BridgeContract.kt`: pure-JVM testable security policy (origin lock `https://appassets.androidplatform.net`, `isMainFrame`, 16 KiB frame cap, method allowlist, URL navigation guard).
- `android/app/src/main/java/com/losslessplayer/android/MainActivity.kt`: `WebViewAssetLoader` serving `/assets/` from `https://appassets.androidplatform.net/assets/dist/index.html`, `WebViewCompat.addWebMessageListener` (`notAndroidBridge`), hardened `WebSettings` (`allowFileAccess = false`, `allowContentAccess = false`, `MIXED_CONTENT_NEVER_ALLOW`, `setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`), `WindowInsetsCompat`, `OnBackPressedCallback`, native fallback error screen, and `onRenderProcessGone`.
- `android/app/src/test/java/com/losslessplayer/android/BridgeContractTest.kt`: unit tests for origin, frame, payload, method, and URL navigation rules.
- `android/app/src/main/res/`: adaptive launcher icon, legacy mipmap PNGs generated from `design-system/not-immersive-editorial/brand/exports/not-icon-dark-app-icon-*.png`, strings, colors, and dark editorial theme.

### 1.4 Remote Android CI & Tests
- `.github/workflows/build-android.yml`: `workflow_dispatch` workflow on `ubuntu-latest`.
- `tests/android-shell-bridge.test.ts` & `tests/android-build-assets.test.ts`: pure Node TypeScript unit/verification tests.

---

## 2. Local Asset Staging & Remote APK CI Guide

### 2.1 Local Staging Verification (Google AI Studio / Node 22)
Run locally in workspace:
```bash
npm run lint
npm run build:android:assets
npm run build:electron
node scripts/run-tests-node.mjs \
  tests/android-shell-bridge.test.ts \
  tests/android-build-assets.test.ts \
  tests/audio-engine.test.ts \
  tests/phase2-playback-queue.test.ts \
  tests/phase75-playback-intelligence.test.ts \
  tests/vinyl-geometry.test.ts
```

> **Gradle Wrapper Note:** `android/gradle/wrapper/gradle-wrapper.properties` pins Gradle `8.11.1` with `distributionSha256Sum=f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6`. No unverified `gradle-wrapper.jar` binary was fabricated in the workspace; `.github/workflows/build-android.yml` provisions Gradle `8.11.1` securely via `gradle/actions/setup-gradle@v4` and verifies the SHA-256 checksum prior to compilation.

### 2.2 Triggering the Remote Debug APK Build on GitHub Actions
1. Sync/commit/push the workspace changes from Google AI Studio to GitHub repository `Skibida-nana/DoReMi-`.
2. Open GitHub -> Repository **Actions** tab -> select workflow **`Build Android Debug APK`** (`.github/workflows/build-android.yml`).
3. Click **Run workflow** (select target branch).
4. Wait for all steps to pass:
   - Node 22 setup & dependency install (`npm ci` with clean fallback if lockfile absent)
   - `npm run lint` + pure Node test suite
   - `npm run build:android:assets`
   - Android SDK API 35 + Build-Tools 35.0.0 + Gradle `8.11.1` setup & wrapper SHA-256 verification
   - `gradle -p android testDebugUnitTest assembleDebug`
   - `aapt2 dump badging` verification (confirms `package: name='com.losslessplayer.android'`, `versionName='0.1.0-shell.8.1.2'`, zero `android.permission.INTERNET`)
   - Staged upload of artifact `NOT-Android-8.1.2-debug` containing `app-debug.apk`, `SHA256SUMS.txt`, and `build-metadata.json`.
5. Download the `NOT-Android-8.1.2-debug` zip artifact from the completed workflow run and extract `app-debug.apk`.

### 2.3 Installing on a Physical Android Phone (API 26+)
- **Via ADB:**
  ```bash
  adb install -r app-debug.apk
  ```
- **Via Direct Sideload:** Copy `app-debug.apk` onto the phone, open with Android Files/Package Installer, allow installation from trusted source if prompted, and install **NỐT**.

---

## 3. Security Hardening Summary (`ANDROID-8.1.2`)
- **Zero `file://` Loading:** All renderer assets load strictly over `https://appassets.androidplatform.net/assets/dist/index.html` via `WebViewAssetLoader`.
- **Origin & Frame Locked Bridge:** `WebViewCompat.addWebMessageListener` restricts `notAndroidBridge` exclusively to `https://appassets.androidplatform.net` and `isMainFrame == true`.
- **Payload & Method Allowlist:** Rejects payloads exceeding `16384` chars, non-JSON frames, unknown protocol versions, and any method outside `ping`, `getRuntimeInfo`, `getPlatformCapabilities`, `getInsets`, `setBackState`, `notifyPlaybackUnavailable`.
- **Zero Network / Storage Permissions:** `AndroidManifest.xml` declares no `INTERNET`, `READ_MEDIA_AUDIO`, or storage permissions, enforces `usesCleartextTraffic="false"` and `allowBackup="false"`, and WebView blocks external HTTP/HTTPS navigation (`shouldOverrideUrlLoading`).
- **Strict Production CSP:** `vite.config.ts` removes `'unsafe-inline'` from `script-src` and `ws:`/`wss:` from `connect-src` in Android production builds.

---

## 4. Intentional `8.1.2` Scope Boundaries
- **Not included in `8.1.2` (by design):**
  - **No Media3 Native Audio Playback yet:** Playing or importing tracks on `ANDROID_NATIVE` honestly notifies the user that native Media3 playback belongs to `ANDROID-8.1.3`. Browser `<audio>` fallback is intentionally blocked.
  - **No SAF / MediaStore Folder Scanning yet:** Local Android file/folder access belongs to `ANDROID-8.1.4`.
  - **No Release Signing / Play Store AAB:** `8.1.2` produces a Debug APK strictly for Product Owner physical UAT.

---

## 5. Physical Android Device UAT Matrix (27 Checks)

| ID | Category | Test Case & Steps | Expected Result | Status |
|---|---|---|---|---|
| **A01** | Build / Install | Trigger `.github/workflows/build-android.yml` on GitHub Actions | Workflow succeeds; `testDebugUnitTest` & `assembleDebug` pass; artifact `NOT-Android-8.1.2-debug` downloads cleanly | PENDING |
| **A02** | Build / Install | Verify APK metadata & SHA-256 (`SHA256SUMS.txt`) | `app-debug.apk` matches `SHA256SUMS.txt`; `package` is `com.losslessplayer.android` | PENDING |
| **A03** | Build / Install | Install `app-debug.apk` on physical Android phone (API 26+) | App installs cleanly with NỐT dark icon and app label **NỐT** | PENDING |
| **A04** | Launch Offline | Enable Airplane Mode (Wi-Fi + Cellular OFF), launch **NỐT** | App opens immediately offline from local `WebViewAssetLoader` assets without network error | PENDING |
| **B01** | Security | Check Android App Info -> Permissions for **NỐT** | Zero runtime permissions requested; no `INTERNET` or storage permissions declared | PENDING |
| **B02** | Security | Inspect `dist/index.html` CSP & bridge origin contract (`aapt2` / CI log) | Production CSP has no `script-src 'unsafe-inline'` and no `ws:`/`wss:`; bridge origin locked to `https://appassets.androidplatform.net` | PENDING |
| **B03** | Offline Shell | Navigate through Home, Library, Playlists, Settings, About while offline | All views render cleanly with zero failed external requests | PENDING |
| **B04** | Audio Boundary | Attempt to trigger Play / Import on Android `8.1.2` shell | No silent crash, no fake song injection, no HTML `<audio>` fallback; honest toast informs Media3 (`8.1.3`) / SAF (`8.1.4`) pending | PENDING |
| **B05** | Fallback Safety | Confirm native fallback UI never triggers on valid launch | Normal WebView shell displays cleanly without crashing or blank screen | PENDING |
| **C01** | NỐT UI / Brand | Inspect Home view typography, colors, theme contrast | Preserves authentic NỐT editorial identity (no generic template look) | PENDING |
| **C02** | NỐT UI / Brand | Inspect Editorial Gallery 7-card composition & touch scroll/swipe | 7 cards render crisply, swipe/scroll smoothly without layout breakage | PENDING |
| **C03** | NỐT UI / Brand | Open Now Playing / Focus Vinyl view (even without active audio) | Focus Vinyl visual layout renders cleanly without overlapping controls or broken arc | PENDING |
| **C04** | Touch & Layout | Inspect TopHeader & MiniPlayer on compact phone width (`< 640px`) | Desktop mini-player button hidden; controls do not clip or overlap | PENDING |
| **C05** | Touch & Layout | Switch Themes, Accent colors, and Glass UI in Settings | Theme changes apply smoothly across views and persist after app restart | PENDING |
| **C06** | Navigation | Switch between Sidebar/Bottom Nav items and sub-pages | All routes transition smoothly without stale overlays | PENDING |
| **D01** | Orientation | Rotate phone between Portrait and Landscape | UI reflows cleanly without clipped headers, cut-off buttons, or stuck layout | PENDING |
| **D02** | System Bars | Inspect top status bar / camera cutout & bottom gesture navigation bar | `--safe-area-top` and `--safe-area-bottom` prevent content overlap under notch or gesture bar | PENDING |
| **D03** | Back Button | Open Queue drawer -> press Android Back button/gesture | Queue closes cleanly instead of exiting the app | PENDING |
| **D04** | Back Button | Navigate deeper (e.g., Now Playing or Settings sub-tab) -> press Android Back | App navigates back step-by-step via `reportAndroidBackState` | PENDING |
| **D05** | Back Button | At Home root (nothing in back stack) -> press Android Back | App exits/backgrounds normally via OS default back handler | PENDING |
| **D06** | Lifecycle | Background app -> open other apps -> resume **NỐT** | App resumes smoothly without white screen, WebView crash, or lost UI state | PENDING |
| **E01** | Truthfulness | Check TopHeader subtitle on Android | Displays **`Android Lossless Shell`** (not `Offline Windows Hi-Res Audio`) | PENDING |
| **E02** | Truthfulness | Open Settings -> **About (Thông tin)** section | Shows runtime **`ANDROID_NATIVE`**, Android SDK/device model, WebView version, and `0.1.0-shell.8.1.2` | PENDING |
| **E03** | Bridge Ping | Tap **"Kiểm tra Bridge"** in About section | Returns live round-trip ping confirmation + bridge protocol `v1` from Kotlin `MainActivity` | PENDING |
| **E04** | Bridge Error Path | Verify `AboutSection` reports Media3 (`8.1.3`) & SAF (`8.1.4`) as pending | Status accurately reflects `pending` capabilities without faking readiness | PENDING |
| **E05** | Desktop Isolation | Confirm desktop-only controls (`enter-desktop-mini-btn`, ASIO/WASAPI audio tools) behave honestly | Desktop-only mini-player button hidden; no Windows native IPC errors | PENDING |
| **E06** | Regression Gate | Run `npm run lint`, `npm run build:electron`, `npm run build:android:assets`, and Node test suite | All local workspace checks pass (`26/26` Node tests PASS; Windows runtime checks marked separately as `WINDOWS_FULL_REGRESSION_NOT_RUN`) | PASS (AI Studio) |
