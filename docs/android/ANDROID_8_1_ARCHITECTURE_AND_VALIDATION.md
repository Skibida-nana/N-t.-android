# ANDROID-8.1.1 — Cross-Platform Runtime Validation & Architecture Plan (`NỐT`)

- **Milestone:** `ANDROID-8.1.1-RUNTIME-ENVIRONMENT-VALIDATION` (`COMPLETED`) -> `ANDROID-8.1.2-ANDROID-APPLICATION-SHELL` (`IMPLEMENTED_IN_WORKSPACE`)
- **Status:** `ANDROID-8.1.2 IMPLEMENTED_IN_WORKSPACE · REMOTE_APK_BUILD_AND_PHYSICAL_UAT_PENDING` (`ADR-058 APPROVED`)
- **Next Task:** `ANDROID-8.1.2` Remote GitHub Actions APK Build & Physical Device UAT (`ANDROID-8.1.3` pending UAT pass)
- **Date:** `2026-12-03`
- **Baseline References:**
  - Windows Stable `v1.0.0` (`PRIVATE_UNSIGNED_V1_0_0_READY`, `PUBLIC_SIGNING_PENDING`, `release/v1.0.0/`, SQLite `v10`, Electron `45.4.1`)
  - Web Migration UAT (`WEB_MIGRATION_PRODUCT_OWNER_UAT_PASS`, `12 PASS / 0 FAIL / 0 NOT RUN`)

---

## 1. Workstream A — Google AI Studio Runtime Environment Audit

Thực thi kiểm tra trực tiếp trên container Google AI Studio (`/app/applet`):

| Thành phần | Kết quả đo thực tế | Trạng thái |
|---|---|---|
| OS & Kernel | `Linux localhost 4.19.0-gvisor #1 SMP x86_64` — `Debian GNU/Linux 12 (bookworm)` | `AVAILABLE_VERIFIED` |
| Memory / Disk | RAM `12288 MB` (`11631 MB` free), Disk `504G` (`393M` used; container ephemeral khi sleep) | `AVAILABLE_VERIFIED` |
| Node.js | `v22.23.5` (`/usr/local/bin/node`) | `AVAILABLE_VERIFIED` |
| npm & Registry | `npm 10.9.9`, `npm ping` → `https://registry.npmjs.org/` `PONG` | `AVAILABLE_VERIFIED` |
| Vite Dev Server | Đang chạy PID `63` (`node scripts/dev.mjs`) → `vite --port 3000 --host 0.0.0.0` | `AVAILABLE_VERIFIED` |
| Git CLI | `/usr/bin/git` (`git version 2.34.1`) | `AVAILABLE_VERIFIED` |
| Local `.git` / Remote Sync | `fatal: not a git repository: .git` trong `/app/applet` (đồng bộ GitHub phụ thuộc nền tảng AI Studio) | `UNAVAILABLE` (CLI push) / `UNKNOWN` (AI Studio UI sync) |
| JDK (`java`, `javac`) | Không tìm thấy | `UNAVAILABLE` |
| Kotlin (`kotlinc`) | Không tìm thấy | `UNAVAILABLE` |
| Android SDK / CLI (`adb`, `sdkmanager`, `avdmanager`, `emulator`, `gradle`, `aapt`, `aapt2`, `apksigner`, `zipalign`) | Không tìm thấy trong `PATH`, `/opt`, `/usr/lib`, `/root/Android`, `/root/.gradle`; không có `ANDROID_HOME` / `ANDROID_SDK_ROOT` / `JAVA_HOME` | `UNAVAILABLE` |
| Android Project Files (`android/`, `gradlew`, `build.gradle*`) | Chưa tồn tại trong workspace | `UNAVAILABLE` |
| Native Electron Binary / Native SQLite Binary | `node_modules/electron/dist` không có; `node_modules/better-sqlite3/build/Release` không có | `UNAVAILABLE` (trên container Linux web) |

**Kết luận môi trường:** Google AI Studio **không thể** biên dịch `.apk`/`.aab` cục bộ vì thiếu hoàn toàn JDK, Gradle và Android SDK. Tuy nhiên workspace có đầy đủ Node 22 + Vite + TypeScript + npm để phát triển/kiểm tra `Shared Core + React UI + bundle dist/` và soạn thảo mã nguồn Gradle/Kotlin (`android/`), kết hợp biên dịch APK từ xa trên GitHub Actions.

---

## 2. Workstream B — Đánh giá 4 Ứng viên Runtime Android

| Tiêu chí | A: Capacitor + React/TS + Kotlin Plugins | B: Native Android Shell (`WebViewAssetLoader` + Typed Bridge) + Media3 | C: Native Kotlin + Jetpack Compose Fallback | D: Remote Build Pipeline (GitHub Actions CI) |
|---|---|---|---|---|
| 1. Khả năng dựng từ AI Studio | CLI `@capacitor/cli` chạy trên Node 22, **nhưng không build APK tại chỗ** | Có thể sinh toàn bộ thư mục `android/` tại AI Studio, **không build APK tại chỗ** | Có thể viết Kotlin/Compose, **nhưng không có preview/compiler tại chỗ** | Không phải runtime; là bộ biên dịch `.apk` Linux `ubuntu-latest` bắt buộc cho A/B/C |
| 2. Đóng gói asset offline | Tích hợp sẵn (`assets/public`) | `assets/dist/` qua `androidx.webkit.WebViewAssetLoader` (`https://appassets.androidplatform.net/`) | Tài nguyên native thuần | Đóng gói `npm run build:web` vào APK |
| 3. Tái sử dụng React/TS UI | ~95–100% | ~95–100% | **0% UI** (phải viết lại toàn bộ màn hình bằng Compose) | Tái sử dụng build script hiện có |
| 4. Bảo toàn bản sắc NỐT (Vinyl, Gallery 7 thẻ, Glass) | Bảo toàn tuyệt đối | Bảo toàn tuyệt đối | Rủi ro lệch rất cao, tốn công tái tạo SVG/arc/glass | N/A |
| 5. Media3 / ExoPlayer | Bắt buộc viết **Custom Kotlin Plugin** cho Media3 | Tích hợp **trực tiếp** Kotlin `MediaLibraryService` / ExoPlayer | Tích hợp trực tiếp | Biên dịch AAR/Gradle bình thường |
| 6. Lockscreen / Background / MediaSession | Qua Custom Media3 Plugin | Native `MediaSessionService` + `ForegroundService` (ổn định nhất) | Native `MediaSessionService` | N/A |
| 7. Storage / Scoped Storage / SAF | `@capacitor/filesystem` hạn chế SAF tree/URI; vẫn cần Kotlin SAF plugin | Native `Intent.ACTION_OPEN_DOCUMENT_TREE` + `takePersistableUriPermission` + `MediaStore` | Native SAF / MediaStore | N/A |
| 8. SQLite & Metadata | Plugin cộng đồng `@capacitor-community/sqlite` | `SQLiteOpenHelper` / Room hoặc giữ adapter JSON→SQLite native | Room / SQLiteOpenHelper | N/A |
| 9. Bluetooth & Audio Focus | Phải viết trong Kotlin plugin | Trực tiếp `AudioManager` focus + `AudioBecomingNoisy` receiver trong Service | Trực tiếp | N/A |
| 10. Android Auto / Automotive | Cần `MediaBrowserService` / `MediaLibraryService` + Car App Library (Java/Kotlin) — Capacitor không tự cung cấp | Chia sẻ thẳng `MediaLibraryService` giữa Phone & Android Auto | Chia sẻ thẳng | N/A |
| 11. Android TV / Google TV | Cần D-Pad focus bridge (`tv-dpads`) trên WebView | D-Pad `KeyEvent` + Leanback/TV manifest trên Shell + `Focus` CSS | Leanback / TV Compose | N/A |
| 12. Tablet Adaptive Layout | CSS Media/Container + Capability Bridge | CSS + `WindowMetrics` (Jetpack WindowManager) đẩy qua Bridge | WindowSizeClass | N/A |
| 13. Hiệu năng máy Android tầm trung | Thêm lớp Bridge/Plugin JS của Capacitor (~vài trăm KB + overhead) | WebView đơn + Bridge tối giản (`WebMessageListener`) | Hiệu năng native cao nhất | N/A |
| 14. Tác động tới AI Studio Web Preview | Không ảnh hưởng nếu tách adapter `!window.losslessApi` | Không ảnh hưởng | Không liên quan Web Preview | Không ảnh hưởng |
| 15. Tác động tới Windows Electron | Cần giữ deps Capacitor khỏi làm nặng/hỏng `electron-builder` | **Zero npm runtime dependencies mới** — 0 rủi ro cho Electron | Rẽ nhánh hoàn toàn | Tách workflow riêng `.github/workflows/build-android.yml` |
| 16. Rủi ro khóa phụ thuộc (Vendor Lock-in) | Trung bình–Cao (Capacitor major upgrades, WebView/Gradle sync) | **Thấp** (thuần AndroidX `webkit` + `media3`) | Thấp (thuần AndroidX) | Chuẩn GitHub Actions |
| 17. Bề mặt bảo mật Bridge | Cần khóa Capacitor origin + plugin permissions | Rất hẹp: allowlist channel qua `WebViewAssetLoader` + `WebMessageCompat`, không expose `file://` | Không có JS bridge | Signing keystore dùng GitHub Secrets |
| 18. Độ phức tạp bảo trì dài hạn | 3 lớp: React + Capacitor JS/CLI + Custom Kotlin | 2 lớp rõ ràng: React/TS Shared + Thin Kotlin Shell (`LosslessBridge`) | 2 codebases song song (Electron TS + Android Kotlin) | Dễ bảo trì |
| 19. Khả năng gỡ lỗi | Logcat + Chrome DevTools WebView inspect | Logcat + Chrome DevTools (`setWebContentsDebuggingEnabled` debug-only) | Android Studio / Logcat | CI build logs + artifact APK |
| 20. Chiến lược Build & Signing | Cần GitHub Actions (hoặc máy ngoài) | Cần GitHub Actions (hoặc máy ngoài) | Cần GitHub Actions (hoặc máy ngoài) | **Bắt buộc** (`ubuntu-latest` + Java 17 + Android SDK 35 + Gradle cache) |

### Quyết định Kiến trúc Đề xuất (Smallest Complete Solution)
- **Kết hợp Ứng viên B + Ứng viên D** (`Thin Native Android WebView Shell` dùng `androidx.webkit.WebViewAssetLoader` + `WebMessageCompat` restricted bridge + **AndroidX Media3 `MediaLibraryService`** + **GitHub Actions Remote APK CI**), **thay cho Capacitor (Ứng viên A)** ở giai đoạn khởi đầu.
- **Lý do kỹ thuật chứng minh từ audit:**
  1. Cả Candidate A (Capacitor) lẫn Candidate B đều **bắt buộc phải viết Kotlin thuần** cho Media3 `MediaSessionService`, SAF persistent URI, Android Auto `MediaLibraryService`, Android Keystore cho DoReMi Connect tokens, và `AudioFocus`. Capacitor không giúp loại bỏ phần Kotlin khó nhất.
  2. Candidate B **không thêm bất kỳ npm package nào** vào `package.json` Windows/Web, không cần `cap sync`, không tạo rủi ro phá `electron-builder` hay `vite.config.ts`, và thu nhỏ tối đa bề mặt tấn công qua `WebViewAssetLoader` (`https://appassets.androidplatform.net/`) + `WebViewCompat.addWebMessageListener` kiểm tra `sourceOrigin`.
  3. **Lưu ý công bằng về Candidate A:** Nếu Product Owner muốn dùng hệ sinh thái plugin có sẵn (ví dụ `@capacitor-community/sqlite` hoặc Capacitor Preferences/StatusBar) để giảm boilerplate Kotlin ban đầu, Candidate A vẫn khả thi kỹ thuật (cũng build qua Candidate D), nhưng vẫn phải giữ audio phát qua custom Media3 Kotlin plugin chứ không được dùng `<audio>` WebView khi chạy nền.

---

## 3. Workstream C — Phân loại Tái sử dụng Mã nguồn Hiện hữu

| Nhóm / Tệp cụ thể | Phân loại | Lý do & Ràng buộc |
|---|---|---|
| `src/shared/types/*.ts` (`track`, `library`, `player`, `playlist`, `stage5`, `stage6`, `connect`, `mini-player`, `session-restore`, `audio-dsp`, `diagnostics`, `ipc`) | `REUSE_AS_IS` | Thuần TypeScript types/contracts; lưu ý đổi tên khái niệm runtime trong doc/adapter thành `LosslessPlatformApi` nhưng **giữ nguyên** `LosslessDesktopApi` để không vỡ Electron. |
| `src/shared/contracts/{library-source,media-protocol,connect-pairing,channels}.ts` | `REUSE_AS_IS` / `REUSE_WITH_ADAPTER` | `library-source.ts`, `connect-pairing.ts` thuần JS (`TextEncoder`). `media-protocol.ts` giữ nguyên cho Electron; Android dùng `content://` / Media3 URI nội bộ. |
| `src/shared/utils/*.ts` (`discovery-engine`, `lyrics-parser`, `lyrics-encoding`, `smart-shuffle`, `playback-controls`, `statistics-engine`, `album-sort`, `natural-sort`, `library-search`, `library-album-identity`, `folder-tree`, `appearance-presets`, `editorial-typography`, `replaygain`, `sleep-timer`, `audio-codec`, `demo-cleanup`, `app-metadata`) | `REUSE_AS_IS` | Thuần thuật toán TS, 0 phụ thuộc Node/DOM/Electron (ngoại trừ `codec-command-builder.ts` & `codec-registry.ts` thuộc desktop Codec Engine). |
| `src/shared/utils/{codec-command-builder,codec-registry}.ts` | `DEFERRED` | Phụ thuộc CLI binary desktop (`ffmpeg`, `flac`...) thuộc Priority 5–6; không đưa vào Android Phone giai đoạn 8.1. |
| `src/renderer/src/player/playback-queue.ts` (`PlaybackQueueController`) | `REUSE_AS_IS` | Comment trong code đã ghi rõ: *"Pure TypeScript controller — completely independent of React, Electron IPC, or HTMLAudioElement."* |
| `src/renderer/src/player/session-restore-coordinator.ts` | `REUSE_WITH_ADAPTER` | Đã tách qua interface `SessionRestoreHostBridge`; chỉ cần nạp adapter lưu snapshot vào Android storage/SQLite thay IPC. |
| `src/renderer/src/player/audio-engine.ts` (`AudioEngine`) | `REFACTOR_REQUIRED` | Hiện gắn chặt `HTMLAudioElement`, `lossless-media://`, `blob:` Web Runtime và `AudioDspGraph`. Phải tách thành `PlaybackEngineFacade` điều phối **1 backend duy nhất tại một thời điểm** (`ElectronHtmlAudioBackend` / `WebBlobAudioBackend` / `AndroidMedia3Backend`). |
| `src/renderer/src/player/audio-dsp.ts` (`AudioDspGraph`) | `DEFERRED` (trên Android) / `PLATFORM_SPECIFIC` (Web Audio) | Web Audio `MediaElementAudioSourceNode` **không thể** xử lý luồng âm thanh do Media3/ExoPlayer giải mã ngoài WebView. EQ/ReplayGain trên Android phải map sang `DynamicsProcessing` / Media3 `AudioProcessor` ở phase sau (`8.1.4+`). |
| `src/renderer/src/components/{FocusMinimalLyrics,VinylTurntable,EditorialPlaylistGallery,EditorialAlbumGallery,HomeEditorialTypography,MiniPlayer,PlaybackBar,TrackList,QueueDrawer,Sidebar,TopHeader,PlaybackModeControls,...}.tsx` | `REUSE_AS_IS` + `REUSE_WITH_ADAPTER` (responsive tokens) | Giữ nguyên component & logic; chỉ bổ sung lớp responsive/capability shell bên ngoài ở `8.1.5+`, **tuyệt đối không sửa** 3 file hình học Focus Vinyl (`FocusMinimalLyrics.tsx`, `focus-radial-layout.ts`, `vinyl-geometry.ts`) hay Editorial Gallery. |
| `src/renderer/src/components/DesktopMiniPlayerApp.tsx` & `src/renderer/src/player/mini-player-bridge.ts` | `PLATFORM_SPECIFIC` (Windows) | Dành riêng cho cửa sổ nổi Electron Desktop (`BrowserWindow` phụ). Trên Android không mở cửa sổ nổi desktop; dùng MiniPlayer nội tuyến + System Notification Media3. |
| `src/renderer/src/pages/{HomePage,PlaylistsPage,PlaylistDetailPage,NowPlayingPage,LibraryPage,SearchPage,AlbumDetailPage,ArtistDetailPage,MixDetailPage,ProfilePage,SettingsPage,StatisticsPage}.tsx` | `REUSE_AS_IS` / `REUSE_WITH_ADAPTER` | Tái sử dụng toàn bộ; `SettingsPage` & `AudioLabPage` ẩn/điều chỉnh các mục desktop-only (`MiniPlayer` cửa sổ rời, FFmpeg binary probe) qua capability flags. |
| `src/renderer/src/pages/ServerPage.tsx` & `src/renderer/src/stores/connect-store*.ts` | `DEFERRED` (Android Connect Client ở `8.1.6+`) | Android giai đoạn 8.1.2–8.1.5 tập trung Offline Local Phone; DoReMi Connect Client (SPKI pinning / HTTPS / Android Keystore) triển khai sau khi playback local ổn định; chế độ Host Server trên Android giữ `DEFERRED`. |
| `src/renderer/src/stores/{library-store,player-store,ui-store,sleep-timer-store,library-browse-memory}.ts` | `REUSE_WITH_ADAPTER` | Hiện gọi `window.losslessApi` với nhánh fallback `web-library-runtime.ts`. Chuẩn hóa qua `getPlatformBridge()` hỗ trợ Electron IPC / Android WebMessage Bridge / Web Preview. |
| `src/renderer/src/utils/{focus-radial-layout,vinyl-geometry,gallery-motion,dynamic-color,adaptive-artwork,title-typography,vietnamese-search,formatters,theme-presets,circular-progress,playlist-validation,queue-virtualization,presentation-lifecycle,animation-policy,keyboard-shortcuts}.ts` | `REUSE_AS_IS` (100% bảo toàn Protected UI) | Thuần tính toán/UI; `keyboard-shortcuts.ts` thêm mapping phím media/D-Pad TV ở pha Adaptive. |
| `src/renderer/src/utils/web-library-runtime.ts` | `REUSE_WITH_ADAPTER` (Web Preview only) | Giữ cho Google AI Studio Web Preview (`!window.losslessApi && !window.notAndroidBridge`). Trên Android APK thật, thư viện cục bộ phải đi qua Native SAF / `MediaStore` + Native SQLite. |
| `src/main/**/*`, `src/preload/index.ts` | `PLATFORM_SPECIFIC` (Windows Electron) | **Giữ nguyên 100%** cho bản Windows `v1.0.0+`. |

---

## 4. Workstream D — Kiến trúc Nền tảng Đề xuất & Mô hình Trạng thái Phát nhạc Duy nhất

```text
+-------------------------------------------------------------------------+
|                    NỐT SHARED CORE (TypeScript)                         |
|  src/shared/* + PlaybackQueueController + Discovery + Lyrics + Stores   |
+-----------------------------------+-------------------------------------+
                                    |
                    LosslessPlatformApi (Typed Contract)
         +--------------------------+--------------------------+
         |                          |                          |
+--------v---------+      +---------v--------+       +---------v---------+
| Windows Electron |      | Web Preview      |       | Android Shell     |
| Preload IPC +    |      | Browser File API |       | WebViewAssetLoader|
| better-sqlite3 + |      | + music-metadata |       | + WebMessageBridge|
| lossless-media://|      | + blob: + <audio>|       | + Kotlin Media3   |
+------------------+      +------------------+       +-------------------+
```

### Quy tắc Bất biến: Single Authoritative Playback State Model
- Trên Android, **Kotlin `MediaLibraryService` (ExoPlayer/Media3)** là **nguồn chân lý duy nhất (Single Authoritative Playback Engine)** cho vị trí (`positionMs`), trạng thái (`idle | buffering | playing | paused | ended | error`), âm lượng/AudioFocus, giải mã tệp và điều khiển Lockscreen/Bluetooth.
- **Cấm chạy song song** WebView `<audio>` và Media3 cho cùng một phiên phát.
- `PlaybackQueueController` (TypeScript) tiếp tục nắm logic nghiệp vụ queue/shuffle/repeat/auto-next/clear-upcoming để giữ hành vi đồng nhất 100% giữa Windows và Android, đồng thời đẩy item kế tiếp/hiện tại sang Media3 (hoặc đồng bộ playlist queue sang Media3 `MediaItem` list để hỗ trợ nút Next/Previous khi WebView bị hệ điều hành suspend dưới nền!).
- **Tương đồng sự kiện khi WebView bị OS đóng băng dưới nền:** Khi người dùng nhấn Next/Previous từ tai nghe Bluetooth hoặc màn hình khóa lúc WebView bị Doze/tạm dừng, Kotlin `MediaLibraryService` tự chuyển `MediaItem` tiếp theo từ queue đã đồng bộ và phát `playbackStateSnapshot` + `queueSync` về JS ngay khi WebView resume.

---

## 5. Workstream E — Kế hoạch Android Audio POC (`ANDROID-8.1.3`)

1. **Lý do loại WebView `<audio>` cho sản phẩm Android:**
   - WebView `<audio>` bị Android tạm dừng hoặc throttle timer khi tắt màn hình / chạy nền, không tích hợp `MediaSessionService` / Foreground Notification / Audio Focus / Bluetooth AVRCP / Android Auto.
2. **Kiến trúc POC trên Media3 (`androidx.media3:media3-exoplayer` + `media3-session`):**
   - **FLAC (`16/44.1`, `24/48`, `24/96`, `24/192`):** Kiểm chứng decoder FLAC gốc của ExoPlayer (`MediaCodec` / Media3 FLAC extractor) đọc trực tiếp `content://` URI từ SAF/MediaStore mà không cần copy ra bộ nhớ tạm.
   - **WAV (`16/44.1`, `24/96`, `24/192`):** Kiểm chứng `WavExtractor` của ExoPlayer.
   - **ALAC (`.m4a` Apple Lossless):** **Chưa mặc định hỗ trợ trên mọi thiết bị Android.** MediaCodec chuẩn của Android nhiều máy không có bộ giải mã `alac` phần cứng/phần mềm. POC `8.1.3` phải kiểm tra trực tiếp trên điện thoại vật lý xem có cần đóng gói `media3-decoder-ffmpeg` (hoặc decoder ALAC nhẹ cấp phép Apache/MIT tương thích, tránh rủi ro bản quyền GPL) hay fallback báo rõ `UNSUPPORTED_CODEC_ON_DEVICE` thay vì crash.
   - **Lifecycle & OS Integration:** Foreground `MediaSessionService`, `Notification` phát nhạc chuẩn Android 13–15, `AudioFocusRequest` (pause on call/loss, duck on transient), `ACTION_AUDIO_BECOMING_NOISY` (rút tai nghe tự pause), xoay màn hình / `Activity` recreate giữ nguyên phiên phát nhạc không ngắt quãng.
3. **Tính trung thực chất lượng âm thanh (Priority 1 — Không đánh lừa người dùng):**
   - Trên Android chuẩn, `AudioTrack` mặc định đi qua `Android AudioMixer` (thường resample về `48 kHz`). Trừ khi xác minh được USB DAC Direct / `AudioMixerAttributes` bit-exact trên Android 14+, giao diện Android tuyệt đối **không gắn nhãn `Bit-Perfect` hay `verified-lossless`** — chỉ hiển thị thông số tệp nguồn (`FLAC · 24-bit / 96 kHz`) và đường xuất thực tế (`Android System Mixer` — `UNVERIFIED_BIT_PERFECT`).

---

## 6. Workstream F — Kiến trúc Adaptive Engine (`ANDROID-8.1.5+`)

Mỗi nền tảng cung cấp `PlatformCapabilities` theo 4 trục:
- **Window Class:** `Compact` (`< 600dp` — Phone dọc), `Medium` (`600–839dp` — Phone gập/Tablet nhỏ), `Expanded` (`>= 840dp` — Tablet/Desktop), `Television` (`10-foot UI`), `Driving` (`Car`).
- **Input Modes:** `touch`, `mouse`, `keyboard`, `dpad`, `rotary`.
- **Runtime Class:** `electron-desktop`, `web-preview`, `android-phone`, `android-tablet`, `android-tv`, `android-auto`.
- **Resource Profile:** `low-memory` (giảm blur/backdrop), `balanced`, `desktop-full`.

| Thiết bị | Thứ tự lộ trình | Chiến lược UI & Audio |
|---|---|---|
| 1. Android Phone | `8.1.2–8.1.5` (Ưu tiên 1) | WebView Compact + Bottom Nav / MiniPlayer thu gọn + Focus Vinyl responsive scale + Media3 `MediaSessionService` |
| 2. Android Car (Android Auto) | `8.2.x` (Ưu tiên 2) | **Không render WebView trên màn hình xe.** Google cấm tùy ý HTML/WebView trên Android Auto; tái sử dụng chung `MediaLibraryService` + Kotlin Browse Tree (`Albums`, `Playlists`, `Recent`, `Favorites`) để Car Head Unit hiển thị template chuẩn an toàn lái xe |
| 3. Android TV / Google TV | `8.3.x` (Ưu tiên 3) | Media3 Service dùng chung + TV Shell điều hướng D-Pad (`DPAD_CENTER`, `KEYCODE_MEDIA_*`) + chữ lớn đọc từ xa (`10-foot`) |
| 4. Android Tablet | `8.4.x` (Ưu tiên 4) | Cùng APK hoặc adaptive bundle: bố cục 2–3 cột (`Medium`/`Expanded`), giữ Sidebar & Dual-Pane Library/Now Playing |

---

## 7. Workstream G — Kế hoạch Bảo vệ Bản sắc NỐT

Các thành phần bất biến khi đưa lên màn hình dọc/ngang điện thoại:
1. **Focus Vinyl (`FocusMinimalLyrics.tsx`, `focus-radial-layout.ts`, `vinyl-geometry.ts`):** Giữ nguyên hình học vòng cung (`ARC_LAYOUT=REQUIRED`), thứ bậc chữ, gradient độ mờ, chiều cao động đa dòng; điều chỉnh tỷ lệ khung chứa theo viewport nhỏ bằng `aspect/scale` mà **không đổi thành cột thẳng** hay phá SHA-256 baseline của các hàm tính toán lõi.
2. **Editorial Playlist Gallery 7 thẻ (`EditorialPlaylistGallery.tsx`, `HomeEditorialTypography.tsx`, `gallery-motion.ts`):** Giữ bố cục editorial và Giant Typography trên màn hình rộng; trên màn hình Compact Phone giữ nguyên cảm giác editorial/carousel có kiểm soát overflow (`overflow-x-clip`) không mất bản sắc.
3. **Adaptive Glass & 19 khóa `PersonalizationPreferences` (`appearance-presets.ts`):** Bảo toàn 4 preset (`crystal`, `frosted`, `ambient`, `solid`), thanh trượt opacity/blur/overlay, tùy biến `power-saver` tự động hạ `backgroundBlurPx` trên máy Android RAM yếu.
4. **Dual-Tone Now Playing (`NowPlayingPage.tsx`) & MiniPlayer (`MiniPlayer.tsx`):** Không nhồi badge debug, giữ ngôn ngữ Hi-Fi Editorial tối giản.

---

## 8. Workstream H — Kiểm toán Bảo mật & Hồi quy Web Migration

Kết quả kiểm tra trực tiếp mã nguồn chuyển đổi Web (`WEB_MIGRATION_PRODUCT_OWNER_UAT_PASS`):

1. **`package.json` (`"build": "vite build && electron-vite build && node scripts/verify-build.mjs"`):**
   - *Hiện trạng:* `.github/workflows/build-windows.yml` (dòng 170) và `npm run dist` gọi `npm run build`. `electron-builder.yml` đã loại `!dist/**` (dòng 18), nên `vite build` không lọt vào bộ cài Windows `.exe`.
   - *Rủi ro:* Ghép `vite build` vào lệnh `build` mặc định làm mọi CI Windows phụ thuộc thành công của Vite Web bundle; bất kỳ plugin Web/Android nào trong `vite.config.ts` bị lỗi sẽ làm hỏng build Windows.
   - *Khuyến nghị cho `8.1.2`:* Tách rõ `"build:web": "vite build --config vite.config.ts"`, `"build:android-web": "vite build --config vite.config.ts --mode android"`, giữ `"build:electron"` độc lập và cân nhắc để CI Windows chạy `npm run build:electron`.
2. **`vite.config.ts` (`allowedHosts: true`, `webCspPlugin()`, `base`):**
   - *Hiện trạng:* `webCspPlugin()` ghi đè `<meta http-equiv="Content-Security-Policy">` **trong cả `serve` lẫn `vite build`**, cho phép `script-src 'self' 'unsafe-inline'` và `connect-src 'self' ws: wss: ...`. Ngoài ra `vite.config.ts` chưa đặt `base: './'` (mặc định `'/'`), và còn file `/index.html` ở root vẫn mang `<title>DoReMi</title>` (dù Vite đang dùng `root: src/renderer`).
   - *Mức độ an toàn hiện tại:* `src/renderer/index.html` gốc vẫn giữ `script-src 'self'` cho Electron (`electron-vite build` không dùng `vite.config.ts`). Nhưng đối với `dist/` đóng gói vào Android APK (`8.1.2`): **BẮT BUỘC** tắt `'unsafe-inline'` trong `script-src` và bỏ `ws: wss:` khi `command === 'build'` (production Web/Android), đồng thời cấu hình `base: './'` hoặc phục vụ qua `WebViewAssetLoader` domain cố định `https://appassets.androidplatform.net/`.
3. **`src/renderer/src/utils/web-library-runtime.ts`:**
   - *Hiện trạng:* Quét file qua `<input type="file">`, đọc tag qua `music-metadata` (`parseBlob`), tạo `URL.createObjectURL(file)` cho audio và cover art, thu hồi `revokeObjectURL` khi re-import/xóa/clear.
   - *Giới hạn & Rủi ro trên Android:* Giữ `File`/`Blob` URL trong RAM không bền vững sau khi OS thu hồi tiến trình WebView và dễ gây OOM với thư viện Hi-Res lớn trên điện thoại 4–8 GB RAM. Trên Android APK thật, **không dùng** `blob:` Web Runtime mà đọc trực tiếp từ Android SAF `content://` URI bằng Media3 + lưu metadata vào SQLite native.
4. **`localStorage` trên Web vs Bảo mật Android:**
   - *Hiện trạng:* `ui-store.ts` và `presentation-lifecycle.ts` dùng `localStorage`/`sessionStorage` làm fallback khi `!window.losslessApi` (theme, playlists web preview).
   - *Ràng buộc bảo mật Android:* Chỉ cho phép dùng `localStorage` cho tùy chọn giao diện không nhạy cảm nếu cần; **TUYỆT ĐỐI CẤM** lưu token ghép nối DoReMi Connect (`r1.*` / LAN token), private key ECDSA, hoặc SPKI trust pin trong `localStorage` — bắt buộc dùng **Android Keystore + `EncryptedSharedPreferences`** trong tầng Kotlin.
5. **Ràng buộc WebView Shell trên Android (`8.1.2`):**
   - Tắt `allowFileAccess`, `allowFileAccessFromFileURLs`, `allowUniversalAccessFromFileURLs`.
   - Phục vụ `dist/` chỉ qua `WebViewAssetLoader` (`https://appassets.androidplatform.net/assets/...`).
   - Giới hạn điều hướng (`shouldOverrideUrlLoading` chặn URL ngoài trừ khi người dùng mở trình duyệt hệ thống có kiểm soát).
   - Bật `setWebContentsDebuggingEnabled` **chỉ khi `BuildConfig.DEBUG`**.
   - Dùng `WebViewCompat.addWebMessageListener` kiểm tra đúng `sourceOrigin` + allowlist lệnh typed thay cho `@JavascriptInterface` tùy tiện.

---

## 9. Workstream I — Lộ trình Thực thi Gia tăng `ANDROID-8.1.2` → `ANDROID-8.1.7`

| Milestone | Mục tiêu | Phụ thuộc | Tài sản / Thay đổi dự kiến | Vùng bảo vệ | Công cụ & Kiểm thử | Tiêu chí thoát (Exit Criteria) & Rollback |
|---|---|---|---|---|---|---|
| **`ANDROID-8.1.2`**<br>Android Application Shell & Remote APK CI (`IMPLEMENTED_IN_WORKSPACE · REMOTE_APK_BUILD_AND_PHYSICAL_UAT_PENDING`) | Tạo shell Android (`android/`), đóng gói `dist/` via `WebViewAssetLoader`, thiết lập `.github/workflows/build-android.yml` tạo Debug APK | PO đã duyệt `ADR-058`; đồng bộ GitHub để chạy Remote CI | `android/` (Gradle Kotlin DSL `AGP 8.7.2`/`Kotlin 2.1.10`, `MainActivity`, `BridgeContract`, `WebViewAssetLoader`, `WebMessageListener`), `.github/workflows/build-android.yml`, tách `build:web` + `build:android:assets` trong `package.json`, siết CSP production trong `vite.config.ts`, tài liệu [`ANDROID_8_1_2_GUIDE_AND_UAT.md`](./ANDROID_8_1_2_GUIDE_AND_UAT.md) | Không sửa Electron `src/main/*`, `src/preload/*`, `migrations.ts`, UI Focus Vinyl/Gallery | AI Studio PASS: `tsc --noEmit`, `build:android:assets`, `build:electron`, `26/26` Node tests; **REMOTE_CI_REQUIRED**: GitHub Actions `testDebugUnitTest assembleDebug` + cài đặt/test offline trên máy thật | APK cài đặt thành công, mở offline không cần Vite/AI Studio, hiển thị đúng NỐT UI. Rollback: xóa `android/` & workflow mới, revert `package.json`/`vite.config.ts`. |
| **`ANDROID-8.1.3`**<br>Audio Engine POC (Media3) | Chứng minh phát FLAC/WAV Hi-Res, thử nghiệm ALAC, Notification + Lockscreen + AudioFocus + xoay màn hình | `8.1.2` | `LosslessPlaybackService` (`MediaLibraryService`), `Media3PlayerController`, `LosslessBridge` protocol cho `play/pause/seek/position/error` | Không phá `audio-engine.ts` nhánh Electron; khóa WebView `<audio>` khi `isAndroidBridge()` | Unit test bridge TS + test JUnit Kotlin trên CI + test vật lý trên điện thoại (FLAC 16/44.1, 24/96, WAV, tắt màn hình 10 phút, rút tai nghe, gọi điện đến) | Phát mượt nền/khóa màn hình không ngắt, trạng thái Media3 ↔ React đồng bộ 1 nguồn, xử lý ALAC trung thực. Rollback: tắt feature flag bridge Android. |
| **`ANDROID-8.1.4`**<br>Android Local Library & Persistent Storage | Quét thư mục nhạc bằng SAF `ACTION_OPEN_DOCUMENT_TREE` + `takePersistableUriPermission`, đọc tag/artwork, SQLite native `library.db` | `8.1.3` | Kotlin `AndroidLibraryScanner`, `AndroidSqliteStore`, `AndroidArtworkProvider` (`https://appassets.androidplatform.net/media/...` hoặc content stream an toàn) | `src/main/database/migrations.ts` (`v10` Windows giữ nguyên) | JUnit DB migration + SAF URI persistence test + cài lại/restart app trên điện thoại không mất thư viện & playlist | Import thư mục nhạc máy thật, tắt mở lại app vẫn giữ nguyên danh sách, phát & sửa playlist offline. |
| **`ANDROID-8.1.5`**<br>Android Phone Adaptive UI & Focus Vinyl Polish | Tối ưu layout Compact Phone dọc/ngang, Safe Area/Insets (`windowInsets`), mini-player mobile, kiểm chứng Focus Vinyl & Editorial | `8.1.4` | `PlatformCapabilities` store, CSS insets (`env(safe-area-inset-*)`), `NowPlayingPage`/`LibraryPage`/`MiniPlayer` responsive hooks | Giữ nguyên geometry vòng cung Focus Vinyl & 7 thẻ Gallery | Visual matrix (360×800, 412×915, landscape), keyboard/gesture test trên điện thoại vật lý | 0 lỗi tràn màn hình/che tai thỏ, Focus Vinyl không chồng dòng, xoay màn hình mượt. |
| **`ANDROID-8.1.6`**<br>DoReMi Connect Client (Android) | Kết nối LAN Direct & Remote HTTPS tới Windows NỐT Host (quét QR `doremi-pair` v1, SPKI pinning via OkHttp/TrustManager, Keystore) | `8.1.4`, `8.1.5` | Kotlin `ConnectClientManager` + Android Keystore + CameraX/QR reader adapter cho UI | Giữ nguyên protocol Windows Host `v1.0.0` (không đổi wire format) | Test loopback/LAN thật Android Phone ↔ Windows `NỐT v1.0.0` + Remote 4G/5G | Ghép nối QR từ PC, duyệt thư viện Host, phát FLAC qua LAN & 4G, không lộ token ra `localStorage`. |
| **`ANDROID-8.1.7`**<br>Hardening, Release Signing & Phone UAT | Bật R8/ProGuard, Signed Release APK/AAB (GitHub Secrets), soak test pin/RAM, tài liệu UAT Phone | `8.1.2–8.1.6` | `proguard-rules.pro`, release signing CI workflow, `docs/android/ANDROID_PHONE_UAT.md` | Không hồi quy Windows CI | Soak test >1h nền + 4G handover + APK release verify (`apksigner` trên CI) | Ký số hợp lệ, pass checklist UAT Phone của Product Owner, chuẩn bị sang `ANDROID-8.2` (Android Auto). |
