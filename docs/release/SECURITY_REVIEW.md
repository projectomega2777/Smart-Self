# KiranaAssist Security & Reliability Review

## 1. Executive Summary

KiranaAssist is designed as a hybrid edge-first retail management application for Indian Kirana store owners. Because Kirana store owners operate with fluctuating connectivity, handling financial records, customer WhatsApp communications, and inventory valuation, the application must adhere to strict enterprise security standards.

This security and reliability review evaluates:
1. Client bundle and APK secret leakage.
2. Multi-branch store data isolation.
3. Offline mutation queue idempotency and data integrity.
4. Android native permission boundaries.
5. Network transport and cleartext restrictions.

---

## 2. Client Secret Leakage Audit

### Threat Model
In a hybrid Capacitor application, all static web assets (`HTML`, `JS`, `CSS`, images) in `out/` are packaged directly into the Android APK (`assets/public/`). If developers place sensitive credentials in `NEXT_PUBLIC_` environment variables or hardcode third-party API keys in client-side components, anyone extracting the APK using standard tools (`apktool`, `unzip`, `strings`) could extract those credentials.

### Audit Findings & Mitigation
- **Google Cloud Vision API Key**:
  - The secret `GOOGLE_CLOUD_VISION_API_KEY` is strictly declared in `.env.local` without the `NEXT_PUBLIC_` prefix.
  - Next.js webpack compiler strips all non-public environment variables from client bundles.
  - Automated tests in `tests/android/android-suite.test.mjs` (Test 2) inspect all `.js` chunk files in `out/_next/static/chunks/` to ensure the Vision API key does not appear anywhere in client code.
  - During APK static export, all requests to the OCR service route through `/api/scan` on the hosted Next.js backend, or fallback safely to heuristic on-device parsing via `src/lib/ocr-parser.ts`.
- **Supabase Anonymous Key**:
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY` is a client-safe public token bounded by Supabase Row-Level Security (RLS) policies.
  - The privileged `SUPABASE_SERVICE_ROLE_KEY` is not exposed anywhere in the client codebase.

---

## 3. Multi-Store Branch Isolation

### Data Model Scoping
Kirana stores often have multiple branches (e.g., Main Chowk, Station Road, Godown). It is imperative that stock updates and supplier purchase orders in one branch do not accidentally mutate or corrupt another branch.

### Architectural Controls
1. **Item Schema Scoping**:
   Every inventory item record includes a mandatory `store_id` foreign key:
   ```typescript
   export interface InventoryItem {
     id: string;
     store_id: string; // Foreign key linking item to specific physical store/branch
     name: string;
     category: string;
     current_stock: number;
     min_stock_threshold: number;
     unit: string;
     cost_price: number;
     selling_price: number;
     expiry_date: string;
     batch_number?: string;
   }
   ```
2. **Context-Level Isolation**:
   In `src/context/InventoryContext.tsx`, queries are strictly filtered by `currentStore.id`:
   - `items`: Active branch items (`item.store_id === currentStore.id`).
   - `allItems`: Enterprise cross-branch aggregate (`allItems.filter(...)`), available only in the Owner Portal with explicit user selection (`viewScope === 'all'`).
3. **Write Isolation**:
   When items are created in `src/app/page.tsx` or `src/app/portal/page.tsx`, `store_id` is automatically populated from `currentStore.id`. It is impossible for an inventory write to omit `store_id`.

---

## 4. Offline Mutation Queue Idempotency & Conflict Resolution

### Problem Statement
Kirana owners often make rapid stock increments/decrements while internet is disconnected (e.g., in a basement godown). If 10 requests are queued while offline, a naive queue might:
- Send duplicate stock updates upon reconnecting.
- Cause race conditions or duplicate network calls.

### Implemented State Machine (`src/lib/mutation-queue.ts`)
1. **Deduplication Threshold**:
   A 2000 ms sliding window prevents identical mutations on the same item:
   ```typescript
   const isDuplicate = queue.some(
     (m) =>
       m.type === type &&
       m.table === table &&
       m.itemId === itemId &&
       m.createdAt > twoSecondsAgo
   );
   ```
2. **Exponential Backoff**:
   When a network mutation fails, retry intervals scale:
   $$\text{delay} = \text{BASE\_DELAY} \times 2^{\text{retry\_count}} + \text{jitter}$$
   Max retries are capped at 5 attempts before marking as dead-letter for user notification.
3. **Local Optimistic Cache**:
   `localStorage` and IndexedDB update synchronously so the UI reacts with zero latency (<16ms) regardless of offline/online state.
4. **Cross-Tab Synchronization**:
   Uses `BroadcastChannel('kirana_inventory_sync')` and `window.addEventListener('storage')` to broadcast local mutations to all open tabs and windows simultaneously.

---

## 5. Android Native Permission Boundary Analysis

### Declared Permissions in `AndroidManifest.xml`
| Permission | Level | Justification |
| :--- | :--- | :--- |
| `android.permission.INTERNET` | Normal | Required for remote Supabase Postgres sync and WhatsApp deep links. |
| `android.permission.ACCESS_NETWORK_STATE` | Normal | Allows detecting online/offline transitions to pause/resume queue. |
| `android.permission.CAMERA` | Dangerous (Runtime) | Allows capturing package expiry dates, batch stamps, and barcodes. Prompts only when user clicks scan. |
| `android.permission.VIBRATE` | Normal | Haptic feedback for retail tactile confirmation (+/- stock counters). |
| `android.permission.POST_NOTIFICATIONS` | Dangerous (Runtime) | Required on Android 13+ (API 33+) to notify owner of critical expiry (<7 days). |

### Zero Privileged Permission Guarantees
KiranaAssist intentionally does **NOT** request:
- ❌ `READ_CONTACTS` / `WRITE_CONTACTS` (WhatsApp is launched via URI deep links `https://wa.me/` rather than reading address book).
- ❌ `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION` (Zero location tracking).
- ❌ `RECORD_AUDIO` (Audio recording is never initiated).
- ❌ `READ_EXTERNAL_STORAGE` / `WRITE_EXTERNAL_STORAGE` (Storage is sandboxed within app cache and Capacitor camera temporary cache).

---

## 6. Network Transport & Cleartext Policy

1. **Cleartext Blocked**:
   In `android/app/src/main/AndroidManifest.xml`:
   ```xml
   android:usesCleartextTraffic="false"
   ```
   Unencrypted `http://` traffic is blocked by the Android operating system at the network security config layer.
2. **Capacitor Custom HTTPS Scheme**:
   In `capacitor.config.ts`:
   ```typescript
   server: {
     androidScheme: 'https',
     cleartext: false,
   }
   ```
   Local WebView files load under `https://localhost` or `https://kiranaassist.app` ensuring standard secure origin features (Web Crypto, Service Workers, indexedDB) function without degradation.
