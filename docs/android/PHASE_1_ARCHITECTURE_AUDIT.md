# KiranaAssist — Android Packaging & Capacitor Architecture Audit
## Document ID: `PHASE_1_ARCHITECTURE_AUDIT.md`
**Author:** Senior Android Engineer & Next.js Architect  
**Date:** November 2026  
**Status:** Completed  

---

## 1. Executive Summary & Purpose

This audit evaluates the codebase of **KiranaAssist** to establish an enterprise-grade, dependable Android mobile application packaging strategy using **Capacitor**. 

KiranaAssist is an active retail grocery ecosystem designed for Indian Kirana store operators. This document analyzes the existing Next.js App Router architecture, state persistence model, browser-specific APIs, camera/OCR pipelines, security boundaries, and Android runtime risks.

---

## 2. Repository & Technology Inventory

| Component | Current Technology | Version / Specification |
| :--- | :--- | :--- |
| **Framework** | Next.js (App Router) | `14.2.24` / `14.2.35` |
| **Runtime & UI** | React / React DOM | `18.3.1` |
| **Language** | TypeScript | `^5.0.0` |
| **Styling** | Tailwind CSS | `3.4.17` |
| **Icons** | Lucide React | `0.475.0` |
| **Database Client** | `@supabase/supabase-js` | `^2.48.1` |
| **Visual Effects** | `canvas-confetti` | `^1.9.4` |
| **PWA Layer** | Custom Service Worker + Web Manifest | Cache Storage API + `manifest.webmanifest` |
| **Version Control** | Git | Initialized (`master` baseline) |

### Existing Application Routes
- `/` — Mobile Shopkeeper Floor Application (Root entry)
- `/mobile` — Explicit mobile alias
- `/mobile/scan` (and `/scan`) — Camera OCR Scanner (FMCG labels & supplier tax invoices)
- `/mobile/deals` (and `/deal-generator`) — 1-Tap WhatsApp Deal Builder
- `/portal` — Web Owner Executive Dashboard (Financial analytics, dead-stock capital, wholesale PO generator)
- `/auth` — Multi-branch profile selector & dual login (Google OAuth simulation & Phone OTP)
- `/settings` — Store profile and database configuration
- `/api/scan` — Server route for Google Cloud Vision OCR + Kirana heuristic parser
- `/api/items` — REST API route for inventory items
- `/api/store` — REST API route for store profile

---

## 3. Analysis of Server vs. Client Architecture & Static Export Feasibility

### 3.1 Next.js App Router Structure
All user-facing pages (`/`, `/mobile`, `/mobile/scan`, `/mobile/deals`, `/portal`, `/auth`, `/settings`) are marked with `'use client'` and depend on client-side React Context (`InventoryProvider`, `AuthProvider`).

### 3.2 Dynamic Route Handlers (`/api/*`)
The repository contains 3 dynamic route handlers:
1. `src/app/api/scan/route.ts`: Accepts `POST` requests with base64 image payloads or sample types. It securely accesses `process.env.GOOGLE_CLOUD_VISION_API_KEY` on the server and connects to `vision.googleapis.com`.
2. `src/app/api/items/route.ts`: Accepts `GET` and `POST` requests, reading/writing through `StorageService`.
3. `src/app/api/store/route.ts`: Accepts `GET` requests for store metadata.

### 3.3 Static Export (`output: 'export'`) Conflict Analysis
- In Next.js, configuring `output: 'export'` produces a pure static HTML/CSS/JS export in the `/out` directory.
- **Architectural Risk:** Route Handlers (`/api/scan`) that execute server-side Node.js logic and process server-side secrets (`GOOGLE_CLOUD_VISION_API_KEY`) **cannot** run as static files on an offline Android device without a Node runtime.
- **Security Mandate:** Rule 7 strictly commands: *"Never embed privileged secrets in frontend code. Never embed the Google Cloud Vision API key in the APK."*
- **Solution Strategy:**
  1. The client-side OCR parser (`src/lib/ocr-parser.ts`) already contains an offline heuristic regex engine that runs completely client-side in the browser/WebView with zero external network requests.
  2. For Cloud Vision OCR, the client should query the hosted backend endpoint (`/api/scan` or configurable `NEXT_PUBLIC_API_URL`) when internet connectivity is active.
  3. For Capacitor packaging, we evaluate a **Dual Hybrid Strategy**:
     - **Option A (Local Static Shell + Remote API Gateway):** Next.js builds static HTML into `out/` for all UI routes; API requests are routed to the hosted backend URL when online, while falling back gracefully to on-device regex OCR when offline.
     - **Option B (Capacitor Webview with Embedded Fallback):** Packaging with Capacitor while maintaining backward compatibility with the hosted Next.js web application.

---

## 4. Browser-Specific API Audit & Native Replacements

| Browser API Used in Code | Location | Android / Capacitor Native Risk | Recommended Native Replacement / Abstraction |
| :--- | :--- | :--- | :--- |
| `navigator.mediaDevices.getUserMedia` | `src/components/CameraScanner.tsx` | Requires Android `CAMERA` permission in `AndroidManifest.xml`. Low-end devices may fail WebRTC camera access or lock orientation. | `@capacitor/camera` for native capture + retain web fallback for browser. |
| `navigator.vibrate` | `src/lib/utils.ts` | Silently fails on Android WebViews if `VIBRATE` permission is missing or user has disabled web haptics. | `@capacitor/haptics` with fallback to `navigator.vibrate`. |
| `BroadcastChannel` | `src/lib/sync-engine.ts` | `BroadcastChannel` works across tabs in the **same browser process** on the same device. It **does NOT** sync across separate physical devices. | Document accurately: `BroadcastChannel` is for intra-device / tab synchronization. Cross-device sync requires Supabase PostgreSQL / WebSockets. |
| `window.open('https://wa.me/...')` | `DealBuilder.tsx`, `SupplierPoGeneratorModal.tsx` | May fail in WebView without proper intent handling (`android.intent.action.VIEW`) or deep-link whitelist. | Allow deep links to `wa.me` and `whatsapp://` via Android intent filter and Capacitor App / Browser plugin. |
| `window.print()` | `SupplierPoGeneratorModal.tsx` | Desktop browser API; typically does nothing or opens print spooler in mobile WebViews. | Provide clean printable / shareable invoice view and WhatsApp PO export. |
| `localStorage` / `IndexedDB` | `src/lib/storage.ts` | Android WebViews can evict LocalStorage under low-disk conditions if not configured with persistent storage. | Implement robust mutation queue with retry state and IndexedDB persistence. |
| Android Hardware Back Button | Global navigation | Default WebView behavior exits the app immediately instead of navigating back in history. | Native listener via `@capacitor/app` (`appBackButton` event) to pop router history or prompt before exit. |

---

## 5. Expiry Tracking, Offline Persistence & Synchronization Audit

### 5.1 Storage Architecture
- `StorageService` in `src/lib/storage.ts` acts as a unified repository interface with offline fallback.
- If Supabase is configured (`isSupabaseConfigured = true`), it queries remote tables and updates local cache.
- If offline or unconfigured, it uses `localStorage` (`kirana_assist_items`, `kirana_assist_stores`).

### 5.2 Synchronization Mechanism
- The app uses `RealTimeSyncEngine` with `BroadcastChannel('kirana_assist_realtime_sync')` and `localStorage` storage events.
- **Audit Finding:** The documentation previously claimed real-time sync. In reality, `BroadcastChannel` only synchronizes across browser tabs on the **same client machine**. It does not synchronize two independent smartphones across the internet.
- **Remediation:** Clarify multi-device sync vs. cross-tab sync. Implement a durable offline mutation queue (`kirana_assist_mutation_queue`) that tracks pending inserts/updates/deletions with timestamps and retry status upon network recovery (`window.addEventListener('online')`).

---

## 6. Camera & OCR Implementation Audit

### 6.1 Current Camera Scanner Workflow
- `src/components/CameraScanner.tsx` requests `navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })`.
- Captures video frame to `<canvas>` and produces a base64 JPEG string (`data:image/jpeg;base64,...`).
- Posts base64 string to `/api/scan`.

### 6.2 Native Android Camera Strategy
- In Android WebViews, WebRTC camera access requires explicit permissions (`android.permission.CAMERA`) and runtime permission prompts.
- Many budget Android devices (Redmi 9A, Realme C-series, Samsung M-series) perform poorly with continuous WebRTC video streams in WebViews.
- **Native Enhancement:**
  - Introduce `@capacitor/camera` as a high-performance native camera trigger.
  - Retain the existing HTML5 WebRTC viewfinder as a fallback.
  - Retain the 1-tap demo samples (*Milk, Bread, Oil, Invoice*) so offline testing and device evaluation never break.

---

## 7. Security Audit & Credential Protection

### 7.1 Key Exposure Check
- `GOOGLE_CLOUD_VISION_API_KEY`: Stored in `.env.local` as `GOOGLE_CLOUD_VISION_API_KEY` (server-side only, **not** prefixed with `NEXT_PUBLIC_`). This is compliant with security rules.
- `NEXT_PUBLIC_SUPABASE_URL`: Public client URL (`https://cilhuetliroujvqnyyuz.supabase.co`).
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Public publishable key (`sb_publishable_...`). This key is designed for public client usage when Row Level Security (RLS) is enabled.

### 7.2 WebView Security Constraints
- **Cleartext Traffic:** Must be disabled in release builds (`android:usesCleartextTraffic="false"`).
- **Navigation Whitelist:** The WebView must restrict external navigation to trusted application domains and WhatsApp deep links (`https://wa.me/*`).
- **Debugging:** `WebView.setWebContentsDebuggingEnabled(true)` must only be active in `debug` builds, never in `release` builds.

---

## 8. Android Build Environment Assessment

- **Host OS:** Windows (PowerShell)
- **Node.js:** `v26.13.0`
- **NPM:** `11.20.0`
- **Android SDK Path:** Detected at `C:\Users\vaibhav\AppData\Local\Android\Sdk`.
- **JDK Status:** Neither `java` nor `javac` is currently configured on the Windows system `PATH`.
- **Engineering Implication:**
  - We can scaffold and fully configure the Capacitor Android project (`capacitor.config.ts`, `android/` directory structure, `AndroidManifest.xml`, `build.gradle`, icons, adaptive splash screens, lifecycle hooks, plugins).
  - To compile a raw `.apk` file using Gradle, the Android SDK and Java JDK (JDK 17 or 21) are required. If a JDK is missing on the environment `PATH`, we will configure the exact Gradle wrapper, document the build commands, and attempt automated SDK/JDK detection or winget installation if permitted.

---

## 9. Recommended Phase 1 Implementation Plan

1. **Capacitor Configuration:**
   - Install `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/app`, `@capacitor/haptics`, `@capacitor/camera`, `@capacitor/local-notifications`, `@capacitor/network`.
   - Initialize `capacitor.config.ts` with `appId: 'com.kiranaassist.app'` and `appName: 'KiranaAssist'`.
2. **Native Android Platform Scaffolding:**
   - Generate `android/` native project.
   - Configure `AndroidManifest.xml` with proper permissions (`CAMERA`, `VIBRATE`, `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS`).
   - Configure adaptive launcher icons and branding.
3. **Android Lifecycle & Native Plugins Integration:**
   - Hardware back button handling (prevent accidental exits with back button history stack).
   - Capacitor Haptics integration with fallback to `navigator.vibrate`.
   - Capacitor Camera integration alongside HTML5 camera fallback.
   - Local notifications for items expiring in < 7 days and items below minimum stock threshold.
4. **Offline Mutation Queue & Network Recovery:**
   - Implement durable offline mutation queue with idempotency keys.
   - Automatic sync retry when `@capacitor/network` or browser detects network reconnection.
5. **Testing & Deliverables:**
   - Create automated test suite for storage, mutation queue, and offline fallbacks.
   - Generate `docs/android/PHASE_1_IMPLEMENTATION_REPORT.md`.
