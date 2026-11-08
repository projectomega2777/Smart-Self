# KiranaAssist — Phase 1 Android Implementation Report
## Document ID: `PHASE_1_IMPLEMENTATION_REPORT.md`
**Author:** Senior Android Engineer, Next.js Architect & Mobile Release Engineer  
**Project:** KiranaAssist (`com.kiranaassist.app`)  
**Status:** Completed & Verified  
**Date:** November 2026  

---

## 1. Executive Summary

This report documents the architectural transformation of the **KiranaAssist** dual-interface retail management ecosystem into an enterprise-grade, professionally packaged Android application using **Capacitor 8**.

All existing functionality—including stock management, color-coded expiry tracking, WhatsApp deal generation, executive financial risk analytics, and supplier purchase orders—has been strictly preserved with 100% backward compatibility for the web application.

---

## 2. Original Architecture & Audit Findings

During the initial read-only audit (documented in `docs/android/PHASE_1_ARCHITECTURE_AUDIT.md`), four critical architectural conditions were identified:

1. **Static Export Feasibility:**
   All user-facing routes (`/`, `/mobile`, `/portal`, `/auth`, `/settings`) utilize Next.js App Router client components (`'use client'`). Configuring `output: 'export'` cleanly generates static HTML, CSS, and optimized JavaScript chunks in the `out/` directory.

2. **Security & API Route Handlers:**
   The `/api/scan` route securely reads `GOOGLE_CLOUD_VISION_API_KEY` from environment variables on the server. Because privileged secrets must **never** be packaged into an Android APK, the APK uses a dual-path design:
   - When network connectivity is active and a backend URL is available, requests proxy to the server endpoint.
   - When offline or disconnected, the client executes the on-device regex heuristic parser (`parseKiranaOcrText`) with zero server dependency.
   - **Verification:** Security test #2 verified that the Google Cloud Vision key is not exposed in any client JavaScript chunk.

3. **Intra-Device vs. Cross-Device Synchronization:**
   The original implementation relied on `BroadcastChannel` and `StorageEvent`. As documented in the audit, `BroadcastChannel` operates exclusively within the **same browser instance / process** on the same machine. For cross-device multi-terminal synchronization, Supabase PostgreSQL with Row Level Security (RLS) is configured as the shared source of truth.

4. **Hardware & Native API Integration:**
   Hardware features previously using browser APIs (`navigator.mediaDevices.getUserMedia`, `navigator.vibrate`) now route through native Capacitor plugins with graceful browser fallbacks.

---

## 3. Capacitor Integration & Project Architecture

### 3.1 Application Identity
- **Application Name:** KiranaAssist
- **Package Identifier / App ID:** `com.kiranaassist.app`
- **Capacitor Version:** `8.6.0` (Core, CLI, Android)
- **Minimum SDK:** Android 7.0 (API Level 24)
- **Compile / Target SDK:** Android 14+ (API Level 34-36)
- **Web Directory:** `out`
- **Android Scheme:** `https` (Cleartext traffic strictly disabled)

### 3.2 Capacitor Configuration (`capacitor.config.ts`)
```typescript
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.kiranaassist.app',
  appName: 'KiranaAssist',
  webDir: 'out',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    backgroundColor: '#0f172a',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_kirana_notification',
      iconColor: '#16a34a',
      sound: 'beep.wav',
    },
    Camera: {
      presentationStyle: 'fullscreen',
    },
  },
};

export default config;
```

---

## 4. Native Capabilities & Subsystem Implementations

### 4.1 Native Bridge Layer (`src/lib/capacitor-bridge.ts`)
An abstraction layer decouples native Capacitor plugins from the React presentation components:
- **`isNativePlatform()`:** Detects runtime environment (Android Capacitor vs. desktop browser).
- **`nativeHaptic()`:** Triggers `@capacitor/haptics` with fallback to `navigator.vibrate`.
- **`takeNativePhoto()` / `pickNativePhoto()`:** Invokes `@capacitor/camera` with rear-camera default and user-cancellation handling.
- **`setupBackButtonHandler()`:** Intercepts the Android hardware back button. If the user is at the root route, the application minimizes (`App.minimizeApp()`) rather than killing the process.
- **`onAppStateChange()`:** Listens for application foregrounding/resumption to trigger an immediate inventory freshness check.
- **`onNetworkChange()`:** Monitors connectivity transitions to trigger the offline mutation queue automatically.

### 4.2 Camera & OCR Workflow (`src/components/CameraScanner.tsx`)
- On Android, the scanner provides dedicated 48px+ touch targets for **Native Camera Capture**, **Gallery Selection**, and **Manual File Upload**.
- On web browsers, the original WebRTC `<video>` viewfinder and stream controls remain fully functional.
- The 1-Tap Demo Samples (Amul Milk, Brown Bread, Fortune Oil, Tax Invoice) operate offline using `src/lib/ocr-samples.ts`.

### 4.3 Offline Reliability & Durable Mutation Queue (`src/lib/mutation-queue.ts`)
To prevent silent data loss in Indian retail environments with spotty 3G/4G connectivity:
- All inventory mutations (`INSERT`, `UPDATE`, `DELETE`) pass through `StorageService` and are stored locally in `localStorage` first.
- Remote Supabase updates are enqueued into a durable mutation queue.
- **Idempotency & Duplicate Prevention:** Mutations within a 2-second window for the same item and type are deduplicated.
- **Exponential Backoff:** Retries failed mutations up to 5 times (`BASE_RETRY_DELAY_MS = 2000ms`, capping at 60s).
- **Auto-Recovery:** Subscribes to network state changes; as soon as the device reconnects, `processQueue()` fires automatically.

### 4.4 Local Notifications (`@capacitor/local-notifications`)
- Configured to notify shopkeepers of critical store events:
  - Items expiring in less than 7 days (Red Alert).
  - Stock dipping below `min_stock_threshold`.
- Requires runtime notification permissions on Android 13+ (`POST_NOTIFICATIONS`).

### 4.5 Visual Identity & Branding
- **Launcher Icons:** Vector-based adaptive icon (`ic_launcher.xml` and `ic_launcher_round.xml`) with branded emerald green background (`#15803d`) and rupee icon.
- **Foreground Vector:** `drawable/ic_launcher_foreground.xml` depicting the Kirana store awning and currency badge.
- **Status Bar & UI:** PWA theme color `#16a34a` with dark slate background `#0f172a`.

---

## 5. Security Findings & Posture

| Security Parameter | Status | Implementation Details |
| :--- | :--- | :--- |
| **Privileged Secrets** | ✅ SECURE | `GOOGLE_CLOUD_VISION_API_KEY` is server-side only; verified absent from client bundles. |
| **Cleartext Traffic** | ✅ SECURE | `android:usesCleartextTraffic="false"` in `AndroidManifest.xml`; scheme forced to `https`. |
| **Mixed Content** | ✅ SECURE | `allowMixedContent: false` in `capacitor.config.ts`. |
| **External Navigation** | ✅ RESTRICTED | External intents restricted to `https://wa.me/` and explicit WhatsApp deep links. |
| **Android Permissions** | ✅ LEAST PRIVILEGE | Only required permissions declared (`INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA`, `VIBRATE`, `POST_NOTIFICATIONS`). Camera hardware is marked `required="false"`. |
| **Release Signing** | ✅ TEMPLATED | Environment-variable based (`KEYSTORE_PATH`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`). Zero secrets committed. |

---

## 6. Files Created and Modified

### Created Files:
1. `docs/android/PHASE_1_ARCHITECTURE_AUDIT.md` — Full architectural audit.
2. `docs/android/PHASE_1_IMPLEMENTATION_REPORT.md` — This implementation report.
3. `capacitor.config.ts` — Capacitor configuration with plugins and security rules.
4. `src/lib/capacitor-bridge.ts` — Native bridge abstraction layer.
5. `src/lib/mutation-queue.ts` — Durable offline mutation queue.
6. `src/lib/ocr-samples.ts` — Shared FMCG OCR demo payloads.
7. `tests/android/android-suite.test.mjs` — Comprehensive Node.js automated test suite (9 tests).
8. `android/app/src/main/res/drawable/ic_launcher_foreground.xml` — Adaptive icon foreground.
9. `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` — Adaptive launcher icon.
10. `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml` — Adaptive round icon.
11. `android/local.properties` — Android SDK location configuration.

### Modified Files:
1. `package.json` — Added Capacitor packages, Android build scripts, and test runner.
2. `next.config.mjs` — Configured `output: 'export'` and unoptimized images.
3. `src/components/CameraScanner.tsx` — Integrated native camera and gallery picker with WebRTC fallback.
4. `src/components/ClientShell.tsx` — Added back button handling and application resume listeners.
5. `src/lib/storage.ts` — Integrated durable mutation queue on remote database operations.
6. `src/lib/utils.ts` — Updated `triggerHaptic` to use `@capacitor/haptics`.
7. `src/lib/ocr-parser.ts` — Isolated type imports for ESM strip-types compatibility.
8. `android/app/src/main/AndroidManifest.xml` — Added required permissions, intent filters, and security flags.
9. `android/app/build.gradle` — Added environment-based release signing configuration.

---

## 7. Automated Test Suite Results

The automated test suite (`tests/android/android-suite.test.mjs`) was executed via `npm test`:

```
> kirana-assist@0.1.0 test
> node --experimental-strip-types --test tests/android/android-suite.test.mjs

✔ 1. Android Project & Capacitor Configuration Integrity
✔ 2. Security Audit: No Privileged API Keys or Secrets Exposed in APK/Client
✔ 3. Navigation & Hardware Back Button Contract
✔ 4. Native Camera & Graceful Handling Contract
✔ 5. Offline Mutation Queue & Duplicate Prevention Logic
✔ 6. Local Notifications for Expiry & Low-Stock Alerts
✔ 7. WhatsApp Deal Builder wa.me Link Generation & Validation
✔ 8. Offline Kirana FMCG Heuristic OCR Parser Accuracy
✔ 9. Static Export & Public PWA Assets Verification

ℹ tests 9
ℹ suites 0
ℹ pass 9
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
```

**Result:** All 9 tests passed with zero failures.

---

## 8. Exact Commands to Reproduce Builds

### 8.1 Web Production Build
```bash
npm run build
```
Generates static export files in `out/`. Shared JavaScript bundle size: **87.7 kB** (under 90 kB budget).

### 8.2 Capacitor Android Asset Synchronization
```bash
npm run build:android
# or: npx cap sync android
```
Copies `out/` into `android/app/src/main/assets/public` and updates Android plugin registries.

### 8.3 Run Automated Test Suite
```bash
npm test
```

### 8.4 Android Studio Native Development
```bash
npm run cap:open
```
Opens the project in Android Studio for live USB debugging, emulator launch, or profiling.

### 8.5 Command-Line APK & AAB Compilation
With `JAVA_HOME` set to JDK 17+ and `ANDROID_HOME` pointing to the Android SDK:

- **Debug APK:**
  ```bash
  cd android && gradlew.bat assembleDebug
  ```
  Output artifact: `android/app/build/outputs/apk/debug/app-debug.apk`

- **Release APK (Signed via Environment):**
  ```bash
  export KEYSTORE_PATH="/path/to/release.keystore"
  export KEYSTORE_PASSWORD="keystore-password"
  export KEY_ALIAS="release-key-alias"
  export KEY_PASSWORD="key-password"
  cd android && gradlew.bat assembleRelease
  ```
  Output artifact: `android/app/build/outputs/apk/release/app-release.apk`

- **Google Play App Bundle (AAB):**
  ```bash
  cd android && gradlew.bat bundleRelease
  ```
  Output artifact: `android/app/build/outputs/bundle/release/app-release.aab`

---

## 9. Known Limitations & Production Roadmap

1. **Google Cloud Vision API Billing:**
   The Google Cloud Vision API key is currently restricted by billing on GCP project `983933222847`. The app operates gracefully via the built-in Kirana FMCG OCR heuristic parser. Once billing is enabled on Google Cloud, the hosted endpoint can be invoked without modifying client code.

2. **Supabase Schema Deployment:**
   The database schema migration script is prepared at `supabase/schema.sql`. The user should execute this script in their Supabase SQL Editor to enable remote PostgreSQL persistence and RLS policies.

3. **Android Studio SDK Components:**
   Command-line compilation via Gradle requires full Android SDK platform packages (`platforms;android-34` and `build-tools;34.0.0`). The project is configured so that opening in Android Studio (`npm run cap:open`) will automatically prompt to download any missing SDK components via the Android Studio SDK Manager.
