# Smart Self — Android Auto-Updater: Feasibility & Design Document

**Author:** Senior Architect  
**Date:** 2026-12-04  
**Status:** Design Phase (No Code Yet)  
**Reference:** AGENTS.md Guardrails

---

## Executive Summary

This document outlines a **practical, security-first architecture** for an in-app Android auto-updater for Smart Self. The design respects Capacitor 8 / Android limitations (no silent install without root/Play Store), leverages existing Supabase + offline-first patterns, and follows AGENTS.md guardrails strictly.

**Recommended Approach:** **Hybrid "Check → Notify → User Choice → Direct APK Download + System Installer Intent"** with Google Play Store fallback. Silent install is **not feasible** on non-rooted devices; we must use Android's `ACTION_INSTALL_PACKAGE` / `ACTION_VIEW` intent which requires user confirmation at the system "Install unknown apps" prompt.

---

## A. Architecture & Data Flow

### A.1 Version Tracking

| Component | Location | Purpose |
|-----------|----------|---------|
| **App Version (client)** | `android/app/build.gradle` → `versionCode` (int), `versionName` (string) | Build-time identity; incremented per release |
| **Latest Version (server)** | Supabase table `app_versions` (new) | Admin-published target version + metadata |
| **Local Cache** | `localStorage` key `smart_self_app_version_cache` | Offline-first: last-known server version + fetch timestamp |

#### Supabase Table: `app_versions`
```sql
CREATE TABLE public.app_versions (
  platform text PRIMARY KEY CHECK (platform IN ('android', 'desktop', 'web')),
  version_code integer NOT NULL,          -- e.g., 3
  version_name text NOT NULL,             -- e.g., "1.2.0"
  min_supported_version_code integer NOT NULL DEFAULT 1,
  min_supported_version_name text NOT NULL DEFAULT '1.0.0',
  force_update boolean NOT NULL DEFAULT false,
  release_notes_en text,
  release_notes_hi text,
  apk_download_url text NOT NULL,         -- Signed APK URL (Supabase Storage or CDN)
  apk_sha256 text NOT NULL,               -- Checksum for integrity verification
  apk_size_bytes bigint NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  is_active boolean NOT NULL DEFAULT true
);

-- RLS: Public read for active versions only
ALTER TABLE public.app_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public read active versions"
  ON public.app_versions FOR SELECT
  USING (is_active = true);
```

> **AGENTS.md Guardrail #2:** Only `anon` key used client-side. Admin writes via service_role in Edge Function / dashboard — never exposed to app bundle.

### A.2 Update Check Triggers

| Trigger | Timing | Implementation |
|---------|--------|----------------|
| **App Launch (Cold Start)** | Every launch | `VersionCheckService.checkOnLaunch()` in `AuthContext` / `Layout` |
| **App Resume (Foreground)** | On `appStateChange` → `isActive: true` | Debounced (min 4h since last check) |
| **Background (Periodic)** | Capacitor Background Task / WorkManager equivalent | Every 24h (configurable via remote config) |
| **Push Notification (Optional)** | Admin-initiated | FCM data message → local notification → user taps → check |

> **Recommendation:** Start with **App Launch + Foreground Resume** only. Background tasks add battery/permission complexity; push requires FCM setup. Can be added later.

### A.3 Admin Publish Flow

1. Admin builds signed APK (`./gradlew assembleRelease`)
2. Admin uploads APK to **Supabase Storage** bucket `app-updates` (or CDN)
3. Admin runs **Edge Function** `publish-android-version` (service_role) that:
   - Computes SHA-256 of APK
   - Inserts/upserts row in `app_versions` with `platform='android'`
   - Optionally sends FCM push to all devices (if implemented)
4. Clients pick up on next check

> **Security:** Edge Function validates APK signature matches expected keystore (optional but recommended). Never expose service_role to client.

### A.4 Client Notification Flow

```
┌─────────────┐     ┌──────────────────┐     ┌─────────────────────┐
│ App Launch  │────▶│ VersionCheckService│───▶│ Supabase app_versions │
└─────────────┘     │ (polling + cache)  │     │ (RLS public read)     │
                    └────────┬───────────┘     └─────────────────────┘
                             │ version_code > local_version_code
                             ▼
                    ┌─────────────────────┐
                    │ Show UpdateDialog   │
                    │ (Update Now / Later)│
                    └──────────┬──────────┘
                               │
              ┌────────────────┼────────────────┐
              ▼                ▼                ▼
       ┌────────────┐  ┌───────────────┐  ┌─────────────┐
       │ Update Now │  │ Schedule Night│  │ Custom Time │
       └─────┬──────┘  └───────┬───────┘  └──────┬──────┘
             │                 │                 │
             ▼                 ▼                 ▼
       ┌─────────────────────────────────────────────────┐
       │ DownloadService → Filesystem → Install Intent   │
       │ (with SHA-256 verification)                     │
       └─────────────────────────────────────────────────┘
```

---

## B. Update Mechanism (Android/Capacitor Specific)

### B.1 Capabilities & Limitations (Honest Assessment)

| Capability | Feasible? | Notes |
|------------|-----------|-------|
| **Silent APK Install (no user prompt)** | ❌ **NO** | Requires `android.permission.INSTALL_PACKAGES` (system app) or rooted device. Play Store does it via privileged API. |
| **Direct APK Download + System Installer Intent** | ✅ **YES** | Standard pattern: download to `Filesystem.Directory.Cache` → `ACTION_INSTALL_PACKAGE` / `ACTION_VIEW` with `FileProvider` |
| **Google Play In-App Update API** | ⚠️ PARTIAL | Requires app distributed via Play Store. Flexible/Immediate modes. **Not usable for sideloaded APKs.** |
| **Capacitor 8 Native Plugin for Install** | ❌ NONE EXISTS | No official Capacitor plugin. Must write custom Android plugin or use `capacitor-bridge.ts` pattern with `WebView.evaluateJavascript` + native Android code. |

### B.2 Recommended Implementation: Custom Capacitor Plugin (Minimal)

**Why not pure JS?** Android 10+ scoped storage + `FileProvider` + intent flags require native Kotlin/Java. Pure JS cannot create content:// URIs or grant URI permissions.

**Plugin Interface (`src/lib/update-bridge.ts`):**
```typescript
// TypeScript definitions only — actual impl in Android plugin
export interface UpdatePlugin {
  // Download APK to app-specific cache dir, return local file path
  downloadApk(options: { url: string; expectedSha256: string }): Promise<{ path: string }>;
  
  // Launch system installer for the downloaded APK
  installApk(options: { filePath: string }): Promise<{ success: boolean }>;
  
  // Check if "Install unknown apps" permission granted for this app
  canInstallUnknownApps(): Promise<{ allowed: boolean }>;
  
  // Open system settings for "Install unknown apps" permission
  openInstallUnknownAppsSettings(): Promise<void>;
}
```

**Android Plugin (`android/app/src/main/java/com/smartself/app/UpdatePlugin.kt`):**
- Uses `DownloadManager` or `OkHttp` + `Filesystem` for download
- Verifies SHA-256 **before** triggering install
- Uses `FileProvider.getUriForFile()` + `Intent.ACTION_INSTALL_PACKAGE` (API 26+) or `ACTION_VIEW` (legacy)
- Returns success/failure to JS bridge

> **AGENTS.md Guardrail #1:** Minimal abstraction. Only 4 methods. No wrapper classes beyond what Capacitor requires.

### B.3 Fallback: Google Play Store Redirect

If:
- APK download fails repeatedly
- User denies "Install unknown apps" permission
- Admin configures `play_store_url` in `app_versions`

→ Open `market://details?id=com.smartself.app` or `https://play.google.com/store/apps/details?id=com.smartself.app`

---

## C. Scheduling Logic

### C.1 User Choice Paths

| Choice | Behavior | Implementation |
|--------|----------|----------------|
| **"Update Now"** | Immediate download + install prompt | `DownloadService.downloadAndInstall()` |
| **"Remind Me Tonight (2 AM)"** | Schedule local notification at 2 AM; on tap → download+install | Capacitor `LocalNotifications.schedule({ at: tonight2AM })` + background check |
| **"Schedule Custom Time"** | User picks time → persisted in `localStorage` + Synced to Supabase `user_update_preferences` | Time picker UI → `UpdatePreferencesService.setPreferredTime()` |

### C.2 Nightly / Scheduled Update Flow

```
User selects "Remind me at 2 AM"
       │
       ▼
┌────────────────────────────────────┐
│ LocalNotifications.schedule({      │
│   id: UPDATE_REMINDER_ID,          │
│   title: "Update Available",       │
│   body: "Tap to install v1.2.0",   │
│   schedule: { at: "2026-12-05T02:00:00" },  │
│   extra: { type: 'app_update' }    │
│ })                                 │
└────────────────────────────────────┘
       │
       ▼ (User taps notification at 2 AM)
┌────────────────────────────────────┐
│ App opens → VersionCheckService    │
│   .checkAndPromptIfNeeded()        │
│ Downloads APK → Install Intent     │
└────────────────────────────────────┘
```

> **Capacitor Limitation:** `LocalNotifications` fires even if app is killed. On tap, app cold-starts. Handle `App.addListener('appUrlOpen')` or check `LocalNotifications.getDelivered()` on launch.

### C.3 Offline-First Resilience (Per AGENTS.md Rule #4)

| Scenario | Handling |
|----------|----------|
| **Offline at check time** | Use cached `app_versions` from `localStorage` (max age 24h). Show "Update available (cached)" banner. |
| **Offline during download** | Queue download via `mutationQueue.enqueue('RPC', 'download_apk', { url, sha256 })` — **custom mutation type**. Process when online. |
| **Download interrupted** | Resume via HTTP Range requests (DownloadManager handles this natively). |
| **Install fails (user cancels)** | Keep `update_available` flag in localStorage. Re-prompt on next launch/resume. |

---

## D. Security & Guardrails (Per AGENTS.md)

| Rule | Enforcement |
|------|-------------|
| **Never expose `service_role`** | Admin publish via Edge Function only. Client uses `anon` key + RLS `SELECT` on `app_versions`. |
| **RLS on version table** | `is_active = true` policy. Admin manages via dashboard/Edge Function with `service_role`. |
| **Validate checksums** | **Mandatory:** SHA-256 verified in **native plugin** before `ACTION_INSTALL_PACKAGE`. Mismatch → abort + alert. |
| **No bypassing security** | If "Install unknown apps" denied → guide user to settings, **never** disable check. If download fails → fallback to Play Store, **never** skip verification. |
| **Tenant isolation** | `app_versions` is global (same for all stores). If multi-tenant versions needed later, add `store_id` column + RLS. |

### D.1 APK Signing & Distribution Security

1. **Keystore:** Single release keystore (configured in `android/app/build.gradle` via env vars)
2. **APK Upload:** Admin uploads to Supabase Storage bucket `app-updates` (private, signed URLs)
3. **Edge Function:** Generates signed URL (1h expiry) → writes to `app_versions.apk_download_url`
4. **Client:** Downloads via signed URL → verifies SHA-256 → installs

> **Never** use unsigned / debug APKs for production updates.

---

## E. File Plan (Concrete Repo Paths)

### E.1 New Files

| Path | Layer | Purpose |
|------|-------|---------|
| `src/lib/update-types.ts` | Domain | TypeScript interfaces: `AppVersion`, `UpdatePreference`, `UpdateCheckResult` |
| `src/lib/update-service.ts` | Application | Core logic: `checkForUpdate()`, `getCachedVersion()`, `shouldForceUpdate()` |
| `src/lib/update-bridge.ts` | Infrastructure | Capacitor plugin TypeScript definitions + web fallback stubs |
| `src/lib/update-preferences-service.ts` | Application | User scheduling: `setPreferredTime()`, `getNextScheduledTime()` |
| `src/lib/download-service.ts` | Application | Orchestrates download + install via bridge; handles retries/queueing |
| `src/components/update/UpdateDialog.tsx` | Presentation | Modal: "Update Available" with 3 choices (Now / Tonight / Custom) |
| `src/components/update/UpdateScheduler.tsx` | Presentation | Time picker for custom schedule |
| `src/components/update/UpdateBanner.tsx` | Presentation | Non-blocking banner for cached/offline update notice |
| `src/app/api/admin/publish-version/route.ts` | Admin (Next.js) | Edge Function equivalent for admin publish (if using Next.js API) |
| `supabase/migrations/20261204_create_app_versions.sql` | DB Migration | Creates `app_versions` table + RLS + indexes |
| `supabase/functions/publish-android-version/index.ts` | Edge Function | Service_role: validates APK, computes SHA-256, upserts `app_versions` |
| `android/app/src/main/java/com/smartself/app/UpdatePlugin.kt` | Native Plugin | Download + SHA-256 verify + FileProvider + Install Intent |

### E.2 Modified Files

| Path | Change |
|------|--------|
| `src/locales/en.ts` | Add `update` namespace with all UI strings |
| `src/locales/hi.ts` | Add Hindi translations for update strings |
| `src/context/AuthContext.tsx` | Call `UpdateService.checkOnLaunch()` after auth restore |
| `src/lib/capacitor-bridge.ts` | Export `UpdatePlugin` registration (or new `update-bridge.ts`) |
| `capacitor.config.ts` | Register `UpdatePlugin` in plugins section |
| `android/app/build.gradle` | Add `FileProvider` authority in `AndroidManifest.xml` (via manifestPlaceholders) |
| `android/app/src/main/AndroidManifest.xml` | Add `<provider>` for `FileProvider` + `REQUEST_INSTALL_PACKAGES` permission (API 26+) |

### E.3 Locale Keys to Add (en.ts + hi.ts)

```typescript
// en.ts additions
update: {
  title: 'Update Available',
  message: 'Smart Self v{{version}} is ready. {{releaseNotes}}',
  releaseNotesPrefix: "What's new: ",
  updateNow: 'Update Now',
  remindTonight: 'Remind Me Tonight (2 AM)',
  scheduleCustom: 'Schedule Custom Time',
  downloading: 'Downloading update ({{percent}}%)...',
  downloadComplete: 'Download complete. Ready to install.',
  installPrompt: 'Tap "Install" in the system dialog to update.',
  installUnknownAppsRequired: 'Please allow "Install unknown apps" for Smart Self in Settings.',
  openSettings: 'Open Settings',
  verificationFailed: 'Update verification failed. The file may be corrupted.',
  downloadFailed: 'Download failed. Please check your connection and try again.',
  installFailed: 'Installation was cancelled or failed. You can try again later.',
  scheduledFor: 'Update scheduled for {{time}}.',
  customTimePickerTitle: 'Choose Update Time',
  customTimeSet: 'Update scheduled for {{time}}.',
  forceUpdateTitle: 'Critical Update Required',
  forceUpdateMessage: 'This version is no longer supported. You must update to continue.',
  forceUpdateAction: 'Update Now',
  later: 'Later',
  checkForUpdates: 'Check for Updates',
  checking: 'Checking...',
  upToDate: 'You are on the latest version (v{{version}}).',
  lastChecked: 'Last checked: {{date}}',
}

// hi.ts additions (translated)
update: {
  title: 'अपडेट उपलब्ध है',
  message: 'स्मार्ट सेल्फ v{{version}} तैयार है। {{releaseNotes}}',
  releaseNotesPrefix: 'नया क्या है: ',
  updateNow: 'अभी अपडेट करें',
  remindTonight: 'रात 2 बजे याद दिलाएं',
  scheduleCustom: 'अपना समय चुनें',
  downloading: 'अपडेट डाउनलोड हो रहा है ({{percent}}%)...',
  downloadComplete: 'डाउनलोड पूरा। इंस्टॉल के लिए तैयार।',
  installPrompt: 'सिस्टम डायलॉग में "इंस्टॉल" टैप करके अपडेट करें।',
  installUnknownAppsRequired: 'कृपया सेटिंग्स में स्मार्ट सेल्फ के लिए "अनजाने ऐप्स इंस्टॉल करें" अनुमति दें।',
  openSettings: 'सेटिंग्स खोलें',
  verificationFailed: 'अपडेट सत्यापन विफल। फ़ाइल खराब हो सकती है।',
  downloadFailed: 'डाउनलोड विफल। कनेक्शन जांचें और पुनः प्रयास करें।',
  installFailed: 'इंस्टॉलेशन रद्द या विफल हुआ। बाद में पुनः प्रयास करें।',
  scheduledFor: 'अपडेट {{time}} के लिए निर्धारित।',
  customTimePickerTitle: 'अपडेट का समय चुनें',
  customTimeSet: 'अपडेट {{time}} के लिए निर्धारित।',
  forceUpdateTitle: 'महत्वपूर्ण अपडेट आवश्यक',
  forceUpdateMessage: 'यह वर्शन अब समर्थित नहीं है। जारी रखने के लिए अपडेट करना आवश्यक है।',
  forceUpdateAction: 'अभी अपडेट करें',
  later: 'बाद में',
  checkForUpdates: 'अपडेट जांचें',
  checking: 'जांच चल रही है...',
  upToDate: 'आप नवीनतम वर्शन (v{{version}}) पर हैं।',
  lastChecked: 'अंतिम जांच: {{date}}',
}
```

---

## F. Verification Steps

### F.1 TypeScript Check
```bash
npx tsc --noEmit
```
- Must pass with zero errors
- All new `update-*` files strictly typed, no `any`

### F.2 Unit Tests (New)
```bash
# Create tests/update/*.test.mjs
npm test
```
- Test `UpdateService.checkForUpdate()` with mocked Supabase
- Test `UpdatePreferencesService` scheduling logic
- Test SHA-256 verification logic (pure TS, no native)

### F.3 Android Integration Test (Manual)
```bash
npm run build:android
npm run cap:run
```
- Verify plugin loads: `console.log(await UpdatePlugin.canInstallUnknownApps())`
- Test download → install flow with test APK
- Test "Install unknown apps" denial → settings redirect

### F.4 Offline/Resilience Tests
```bash
# Simulate offline: chrome devtools → Network → Offline
npm run test:inventory  # Ensure mutation queue still works
```

### F.5 Production Build
```bash
npm run build
npm run android:release  # or android:bundle for AAB
```
- Verify `versionCode`/`versionName` in `android/app/build.gradle` matches published version
- Verify APK installs correctly on test device

### F.6 Security Review Checklist
- [ ] No `service_role` key in client bundle (grep for `service_role`)
- [ ] RLS policy on `app_versions` allows only `is_active = true` reads
- [ ] SHA-256 verified in **native code** before install intent
- [ ] APK download URL is signed (short expiry) or from trusted CDN
- [ ] Force-update respects `min_supported_version_code` (blocks app if below)

---

## G. Implementation Phasing (Practical Roadmap)

### Phase 1: Core Check + Dialog (Week 1)
- Supabase migration + `app_versions` table
- `UpdateService` + `UpdateDialog` component
- Locale keys (en/hi)
- App launch check integration
- **No download yet** — just "Update Now" opens Play Store link

### Phase 2: Direct APK Download + Install (Week 2)
- Custom Capacitor plugin (`UpdatePlugin.kt`)
- `DownloadService` + SHA-256 verification
- `installApk()` bridge
- "Update Now" → download → system installer

### Phase 3: Scheduling + Notifications (Week 3)
- `UpdatePreferencesService` + `LocalNotifications`
- "Remind Tonight" + "Custom Time" UI
- Background notification handling

### Phase 4: Admin Publish Pipeline (Week 4)
- Edge Function `publish-android-version`
- Admin UI (or CLI script) to upload APK + publish
- FCM push (optional)

### Phase 5: Hardening (Week 5)
- Force-update enforcement
- Resume downloads / retry logic
- Play Store fallback
- Full test suite + security audit

---

## H. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **User denies "Install unknown apps"** | High | Update blocked | Clear UX explaining why needed + Settings deep link; Play Store fallback |
| **APK download corrupted / MITM** | Low | Security breach | **Mandatory SHA-256 in native plugin**; signed Supabase Storage URLs |
| **Capacitor plugin breaks on Android version upgrade** | Medium | Install fails | Test on API 24–34; use `DownloadManager` (system) not custom HTTP |
| **Admin publishes bad version (breaks app)** | Low | All users stuck | `min_supported_version_code` + staged rollout (percentage) in future |
| **Offline users never get update** | Medium | Fragmented versions | Cached version check + notification on next online; mutation queue for download |

---

## I. AGENTS.md Guardrail Compliance Summary

| Guardrail | Compliance |
|-----------|------------|
| **#1 Simplicity** | Minimal plugin (4 methods), single `UpdateService`, no over-abstraction |
| **#2 Security** | No service_role client-side; RLS on `app_versions`; SHA-256 verified in native code; no bypass |
| **#3 Boundaries** | `update-service.ts` (Application) orchestrates; `update-bridge.ts` (Infrastructure) native; UI components (Presentation) only consume |
| **#4 Offline-First** | Cached version check; mutation queue for download; local preferences |
| **#5 No Hallucination** | Version data only from Supabase; checksum verified; no fake version numbers |

---

## J. Open Questions for Stakeholder

1. **Distribution Channel:** Is the app currently on Google Play Store? (Affects In-App Update API availability)
2. **Admin UI:** Do you want a web admin page for publishing, or is CLI/Edge Function sufficient?
3. **Force Update Policy:** Should `min_supported_version_code` block app usage entirely, or just nag aggressively?
4. **Rollout Strategy:** Phased rollout (percentage of users) needed from day one?
5. **Desktop/Windows:** Electron `electron-updater` already in deps — should this design align with desktop updater?

---

**Next Step:** Stakeholder review → Approve Phase 1 scope → Create Git checkpoint → Begin implementation.