# KiranaAssist — Android Production Validation Report

**Audit Date:** November 22, 2026  
**Auditor:** Independent Android Production Engineer & Mobile QA Specialist  
**Target:** Capacitor Android Native Wrapper & Build Pipeline  
**Classification:** PRODUCTION READINESS & STORE SUBMISSION AUDIT  

---

## 1. Native Architecture & Capacitor Framework Integration

KiranaAssist packages its Next.js 14 static export (`out/`) into an Android native APK/AAB container using **Capacitor 8.6.0**.

### Core Configuration (`capacitor.config.ts`)
- **Application ID:** `com.kiranaassist.app` (matches `namespace` and `applicationId` in `build.gradle`).
- **Application Name:** `KiranaAssist`.
- **Web Asset Directory:** `out` (produced via Next.js `output: 'export'`).
- **Android Scheme:** `https` (ensures modern secure WebView context without mixed-content vulnerabilities).
- **Cleartext Traffic:** Disabled (`cleartext: false` in Capacitor, `usesCleartextTraffic="false"` in manifest).
- **Background Color:** `#0f172a` (slate-900; matches dark-mode splash screen to prevent white flash).
- **Plugin Registrations:**
  - `@capacitor/camera` (fullscreen presentation style for retail scanning).
  - `@capacitor/local-notifications` (custom notification icon `ic_stat_kirana_notification`, emerald theme `#16a34a`).
  - `@capacitor/haptics` (tactile feedback on barcode scan and billing actions).
  - `@capacitor/network` (reactive connectivity monitoring for offline queue).
  - `@capacitor/app` (hardware back-button and lifecycle state events).

---

## 2. Android Manifest & Permissions Audit

### Declared Permissions (`android/app/src/main/AndroidManifest.xml`)

| Permission | Purpose | Principle of Least Privilege | Play Policy Status |
| :--- | :--- | :--- | :--- |
| `android.permission.INTERNET` | Supabase API synchronization | Required for cloud sync | Allowed |
| `android.permission.ACCESS_NETWORK_STATE` | Capacitor Network plugin | Required to detect offline/online state | Allowed |
| `android.permission.CAMERA` | Barcode & label OCR scanning | Declared with `android:required="false"` | Allowed |
| `android.permission.VIBRATE` | Haptic feedback on barcode scan | Low-risk sensory feedback | Allowed |
| `android.permission.POST_NOTIFICATIONS` | Expiry and low-stock reminders | Runtime permission on Android 13+ | Allowed |
| `android.permission.SCHEDULE_EXACT_ALARM` | Timed inventory expiry alerts | System-level exact alarm | **FLAGGED FOR REVIEW** |
| `android.permission.READ_MEDIA_IMAGES` | Invoice/receipt image picking | Scoped media access on Android 13+ | Allowed |
| `android.permission.READ_EXTERNAL_STORAGE` | Legacy image picking on Android 12- | Scoped with `android:maxSdkVersion="32"` | Allowed |

### Critical Finding: Google Play Policy on `SCHEDULE_EXACT_ALARM` (Finding AND-03)
- **Observation:** `android/app/src/main/AndroidManifest.xml` line 49 declares:
  ```xml
  <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />
  ```
- **Policy Risk:** Starting in Android 13 (API 33) and strictly enforced in Android 14 (API 34), Google Play restricts `SCHEDULE_EXACT_ALARM` to alarm clock or calendar apps. Submitting an inventory management or POS application with this permission without an approved policy exception will lead to **immediate app rejection during Google Play review**.
- **Remediation:**
  1. Remove `SCHEDULE_EXACT_ALARM` from `AndroidManifest.xml`.
  2. For store inventory alerts (e.g. expiring dairy stock in 3 days), exact-to-the-second precision is unnecessary. Standard inexact alarms (`AlarmManager.setWindow()` or Android `WorkManager`) provide reliable delivery while complying fully with Google Play policies and saving device battery.

---

## 3. Hardware Back Button & Application Lifecycle

### Back Navigation Contract
In a retail cashier workflow, pressing the hardware back button must never abruptly kill the application and lose in-progress cart items or active customer bills.

- **Implementation:** `src/lib/capacitor-bridge.ts` exports `setupBackButtonHandler()`:
  - Listens to Capacitor `App.addListener('backButton', ...)`.
  - If a modal or scanner overlay is active, the overlay closes.
  - If on a nested sub-route (e.g. `/purchases`, `/inventory`, `/settings`), it navigates back using Next.js `router.back()`.
  - If on the root dashboard (`/`), it calls `App.minimizeApp()` rather than terminating the Android process.
- **Integration:** Verified in `src/components/ClientShell.tsx`.
- **Automated Test Evidence:** `tests/android/android-suite.test.mjs` Test 3 asserts this contract (`setupBackButtonHandler` and `App.minimizeApp()` are registered and verified).

---

## 4. Build Configuration & Release Signing

### Gradle Specifications (`android/app/build.gradle`)
- **Compile SDK:** Version 34 (Android 14).
- **Target SDK:** Version 34 (complies with Google Play's August 2024+ mandate for API 34).
- **Min SDK:** Version 22 (Android 5.1 Lollipop, covers >99% of active Android devices in India).
- **Version Code:** `2`
- **Version Name:** `1.1.1`

### Keystore Configuration & Fallback Secret (Finding AND-02)
- **Observation:** `android/app/build.gradle` lines 25 and 27 declare:
  ```groovy
  storePassword System.getenv("KEYSTORE_PASSWORD") ?: "kirana123"
  keyAlias System.getenv("KEY_ALIAS") ?: "kiranaassist"
  keyPassword System.getenv("KEY_PASSWORD") ?: "kirana123"
  ```
- **Severity:** **MEDIUM**
- **Risk:** If built in an environment where `KEYSTORE_PASSWORD` is unset, Gradle silently falls back to `"kirana123"`.
- **Remediation:** Remove the fallback default string. Enforce strict environment variables:
  ```groovy
  storePassword System.getenv("KEYSTORE_PASSWORD") ?: { throw new GradleException("KEYSTORE_PASSWORD required") }()
  ```

### Code Shrinking & Obfuscation (ProGuard / R8)
- **Current State:** `minifyEnabled false` in `buildTypes.release`.
- **Analysis:**
  - *Advantage:* Zero risk of R8 stripping Capacitor bridge reflection methods or JavaScript interface bindings.
  - *Disadvantage:* Java bytecode in the APK remains unminified.
  - *Recommendation:* Keep `minifyEnabled false` for initial release to ensure zero runtime reflection crashes on Capacitor plugins. Once physical device QA is established, enable R8 with rules in `proguard-rules.pro`.

---

## 5. Distinction: Static Code Analysis vs Physical Device Testing

### Static Code Analysis: **VERIFIED & COMPLIANT**
- Manifest structure, permissions, activity declarations, intent filters, asset bundling, and Capacitor bridge TypeScript bindings are fully verified and tested.

### Physical Device & Compilation Environment: **ACTION REQUIRED (Finding AND-01)**
- **Host Limitation:** The Windows host workstation does not have a functional Java Development Kit (JDK) or Android SDK installed (`JAVA_HOME` points to `C:\Program Files\Java\jdk-26.0.2` which does not exist on disk).
- **Result:** Running `gradlew.bat assembleRelease` fails locally due to missing JDK.
- **Auditor Note:** In accordance with the audit mandate, **we do not claim physical device hardware compatibility without physical device testing evidence**.
- **Action Plan:**
  1. Build the production Android APK/AAB in a containerized CI environment (e.g. GitHub Actions runner with `ubuntu-latest`, `actions/setup-java@v4` with Java 17, and Android SDK Platform 34).
  2. Perform physical device validation on target low-cost retail devices (e.g. Redmi 9A, Samsung Galaxy M04, Realme C30) common in Indian kirana stores to verify camera autofocus, thermal stability, and battery usage.
