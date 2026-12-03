# NEXT_TASK.md — Bộ nhớ tiếp nối công việc

- **Active Task:** `ANDROID-8.1.2-ANDROID-APPLICATION-SHELL`
- **Status:** `GITHUB_SYNC_REQUIRED — REMOTE_APK_CI_READY`
- **Previous Task:** `ANDROID-8.1.1-RUNTIME-ENVIRONMENT-VALIDATION` · **COMPLETED (`ANDROID_RUNTIME_VALIDATION_PASS (REMOTE_CI_REQUIRED)`)**
- **Last Updated:** `2026-12-03`
- **Primary Development Environment:** Google AI Studio (Node.js `v22.23.5`, npm `10.9.9`, Vite `:3000`); remote APK builds execute on GitHub Actions CI (`JDK/Gradle/Android SDK` are `UNAVAILABLE` in AI Studio).
- **Baseline Checkpoints Preserved:**
  - `WEB_MIGRATION_PRODUCT_OWNER_UAT_PASS` (`12 PASS / 0 FAIL / 0 NOT RUN`)
  - `NOT-WINDOWS-STABLE-FINALIZATION` (`PRIVATE_UNSIGNED_V1_0_0_READY` · `PUBLIC_SIGNING_PENDING`, `release/v1.0.0/`, SQLite `v10`, Electron `45.4.1`)
- **Approved Architecture (`ADR-058`):** Thin Native Kotlin Android Shell (`android/`) + `androidx.webkit` (`WebViewAssetLoader`, `WebViewCompat.addWebMessageListener`) + strict production CSP + `.github/workflows/build-android.yml`.
- **Protected Areas (Do Not Regress):** `src/main/**`, `src/preload/**`, `src/main/database/migrations.ts` (`v10`), `com.losslessplayer.desktop`, Focus Vinyl arc layout, Editorial Gallery 7-card layout, Windows Electron release packaging.
- **Next Valid Action:** Sync workspace changes to GitHub (`Skibida-nana/DoReMi-`), trigger `.github/workflows/build-android.yml` (`Build Android Debug APK`) to compile & download `NOT-Android-8.1.2-debug`, execute the 27-point physical device UAT checklist in `docs/android/ANDROID_8_1_2_GUIDE_AND_UAT.md`, and upon UAT pass request Product Owner approval to start `ANDROID-8.1.3` (Media3 Audio Engine POC).

