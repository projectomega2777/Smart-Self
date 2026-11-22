# KiranaAssist — Offline-First Reliability & Synchronization Report

**Audit Date:** November 22, 2026  
**Auditor:** Independent Database Reliability Engineer & Application QA Architect  
**Classification:** DATA INTEGRITY & SYNCHRONIZATION AUDIT  

---

## 1. Offline-First Architecture Overview

KiranaAssist is engineered around an **Offline-First, Optimistic Local-Write** architectural pattern. Indian retail kirana stores frequently encounter spotty cellular network coverage, power fluctuations, and temporary ISP interruptions. The application must guarantee that billing, inventory management, and customer checkouts proceed uninhibited without network connectivity.

### The Write Boundary Contract
Every state-mutating operation follows a strict lifecycle:
```
           User Initiates Action
                     │
                     ▼
         ┌───────────────────────┐
         │ 1. Local Cache Update │  <-- StorageService writes local storage
         └───────────┬───────────┘
                     │
                     ▼
         ┌───────────────────────┐
         │ 2. Remote Call Attempt│
         └───────────┬───────────┘
                     │
            Network Failure / Timeout
                     │
                     ▼
         ┌───────────────────────┐
         │ 3. Mutation Enqueue   │  <-- Durable FIFO queue in localStorage
         └───────────┬───────────┘
                     │
          Connectivity Restored
                     │
                     ▼
         ┌───────────────────────┐
         │ 4. Deterministic Sync │  <-- Exponential backoff & SQLSTATE audit
         └───────────────────────┘
```

---

## 2. Local Persistence & Cache Isolation

### Storage Engine
- **Primary Cache:** `window.localStorage` managed through `StorageService` (`src/lib/storage.ts`).
- **Key Partitioning:**
  - `kirana_assist_inventory`: Authoritative local inventory list.
  - `kirana_assist_mutation_queue`: Durable queue of pending mutations.
  - `kirana_assist_sync_status`: Timestamps of last sync attempts and success.
  - `kirana_theme_preference`: Immediate visual presentation preference.
  - `kirana_language_preference`: Bilingual locale selection.
- **Fail-Closed Private Storage Fallback:** If `localStorage` access throws (e.g. Safari Private Mode or locked WebView sandbox), `StorageService` falls back gracefully to in-memory state, preventing application crashes.

### Tenant Isolation in Cache
All cached inventory records, purchase orders, and sales contain strict `store_id` UUID foreign keys. When a user switches stores or logs out, the application context resets local cached state, preventing cross-merchant data leakage.

---

## 3. Durable Mutation Queue (`MutationQueue`)

The offline queue is implemented in `src/lib/mutation-queue.ts`.

### Queue Lifecycle Specifications
- **Queue Format:** JSON array of `QueuedMutation` objects:
  ```typescript
  interface QueuedMutation {
    id: string;               // Unique idempotency key (mut-<timestamp>-<hash>)
    type: MutationType;       // 'INSERT' | 'UPDATE' | 'DELETE' | 'RPC'
    table: string;            // Target table or RPC procedure name
    data: Record<string, any>;// Payload
    itemId?: string;          // Target record UUID
    createdAt: number;        // Monotonic timestamp
    retryCount: number;       // Current attempt index
    lastError?: string;       // Last observed error message
    status: 'PENDING' | 'RETRYING' | 'FAILED';
  }
  ```
- **Max Retries:** 5 attempts before marking as `FAILED`.
- **Backoff Algorithm:** Exponential with jitter:
  $$\text{Delay} = \min\left(2000 \times 2^{\text{retryCount}}, 60000\right)\text{ ms}$$
- **Deduplication Threshold:** Mutations matching `type`, `table`, `itemId`, and created within 2,000 ms are skipped.

---

## 4. SQLSTATE-Aware Termination Protocol

A critical flaw in standard offline sync engines is infinite retrying of permanent errors (e.g. permission denied or constraint violations), causing battery drain and server retry storms.

KiranaAssist resolves this with **SQLSTATE-Aware Error Classification**:

```
                              Mutation Fails
                                     │
                    ┌────────────────┴────────────────┐
                    │                                 │
            Transient Error                  Permanent Invariant
         (Network, 40P01, 500)             (42501, 23514, 23505, 02000)
                    │                                 │
                    ▼                                 ▼
         Increment retryCount                Mark Status: 'FAILED'
         Exponential backoff                 HALT RETRIES IMMEDIATELY
         Retry when online                   Preserve in queue for audit
```

### Verified Permanent Codes
1. `42501` (Insufficient Privilege / RLS Denial): User lacks authorization. Retrying will never succeed with current JWT.
2. `23514` (Check Constraint Violation): Price below cost floor, margin violation, or negative stock.
3. `02000` (No Data Found): Referenced inventory item or store does not exist.
4. `23503` (Foreign Key Violation): Target parent entity was deleted.
5. `23505` (Unique Constraint / Idempotency Collision): Record already processed or conflict.

---

## 5. Conflict Resolution & Concurrency Control

### Optimistic Concurrency with `quantity_version`
Inventory updates and procurement GRN receipts employ optimistic locking using an integer column `quantity_version`:
1. The client reads item with `quantity_version = N`.
2. When submitting an update or deduction, the query asserts:
   ```sql
   UPDATE public.inventory_items
   SET current_stock = current_stock - $delta,
       quantity_version = quantity_version + 1
   WHERE id = $itemId AND quantity_version = $expectedVersion;
   ```
3. If another cashier modified the item in the interim, 0 rows are affected. The service catches the mismatch, re-fetches the latest balance, and recalculates stock.

### Deadlock Detection & Retry
In concurrent multi-item sales transactions, KiranaAssist enforces **deterministic row lock ordering**:
- `post_sale_atomic` sorts line items deterministically by `inventory_item_id` before acquiring row-level locks via `FOR UPDATE`.
- If an unavoidable PostgreSQL serialization failure or deadlock occurs (`40001` or `40P01`), `SalesService` catches the conflict and automatically retries the operation up to 3 times with backoff.

---

## 6. Offline Transaction Integrity & Cryptographic Tickets

When an offline cashier must apply an override or promotional deal:
1. The client supplies an `offline_ticket` JSON payload in `post_sale_atomic`.
2. PostgreSQL reconstructs the canonical message string and validates the HMAC-SHA256 signature against `private.store_security_settings`.
3. If the ticket is valid and within its `valid_until` window, `post_sale_atomic` marks the ticket consumed and records `sale_id`.
4. If an attacker replays the same ticket, the unique consumption check fails with SQLSTATE `23514`.

---

## 7. Reliability Test Results

| Test Scenario | Condition | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Ambiguous Network Outcome** | RPC times out after server commit | Replay returns existing sale record; zero double-deduction | Tested in Phase 4.3 Test 6 | **PASSED** |
| **Transient Conflict (40P01)** | Concurrent transactions lock items | Catch 40P01 and retry up to 3 times | Tested in Phase 4.3 Test 7 | **PASSED** |
| **Cross-Store Idempotency** | Store B sends Store A idempotency key | Rejected with 42501; zero data leakage | Tested in Phase 4.3 Test 8 | **PASSED** |
| **Overselling / Stock Depletion** | Sale exceeds available inventory balance | Clamped or rejected with 23514; stock never negative | Tested in Phase 3 POS Test 5 | **PASSED** |
| **Permanent Auth Failure** | Cashier attempts unauthorized deletion | Terminates retries; status set to `FAILED` | Tested in Auth Errors Test 3 | **PASSED** |
| **Repeated App Restarts** | Session reload during offline sync | Persisted token survives slow or failed validation | Tested in Auth Session Test 2 | **PASSED** |

---

## 8. Offline Engine Recommendations

1. **Guard `isDuplicate` on Null Item IDs (Priority: Low):**
   - In `src/lib/mutation-queue.ts`, line 104 compares `m.itemId === mutation.itemId`. If two distinct records are enqueued without `itemId` within 2 seconds, `undefined === undefined` could skip the second mutation.
   - *Fix:* Ensure `mutation.itemId` is truthy before matching on `m.itemId === mutation.itemId`.
