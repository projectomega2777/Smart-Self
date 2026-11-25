# KiranaAssist — Phase 4.4.1 / 4.4.1.2 / 4.4.1.3 Security Findings Register

**Reconciled Date:** 2026-11-25  
**Current Branch:** `phase-4.4.1.3-security-fixes`  
**Phase 4.4.1.2 Checkpoint:** `checkpoint-post-phase-4.4.1.2` (`165d5b9`)  
**Phase 4.4.1.1 Baseline:** `44c80a3`  

> **Status Taxonomy:** `FIXED AND VERIFIED` | `FIXED BUT NOT INDEPENDENTLY VERIFIED` | `PARTIALLY FIXED` | `NOT FIXED` | `BLOCKED`

---

## 1. Phase 4.4.1 Findings (`SEC-4.4.1-01` – `SEC-4.4.1-20`)

| Finding ID | Severity | Affected Component | Corrective Migration / Source | Status |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-4.4.1-01** | Critical | `issue_offline_authorization_ticket` | `20261125`, `20261126`, `20261128` | **FIXED AND VERIFIED** (PGlite real-role `SET LOCAL ROLE` verified; live Supabase `NOT VERIFIED`) |
| **SEC-4.4.1-02** | High | `public.offline_authorization_tickets` | `20261125`, `20261127` | **FIXED AND VERIFIED** (PGlite catalog verified) |
| **SEC-4.4.1-03** | High | `post_sale_atomic` / Offline tickets | `20261125`, `20261126` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-04** | Critical | `post_sale_atomic` / Price Overrides | `20261125` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-05** | High | `post_sale_atomic` / Custom Items | `20261125` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-06** | Medium | `PricingEngine` / Reason validation | `src/lib/pricing-engine.ts`, `20261125` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-07** | High | `post_sale_atomic` & `PricingEngine` | `20261125`, `src/lib/pricing-engine.ts` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-08** | High | `MutationQueue.processQueue` | `src/lib/mutation-queue.ts` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-09** | Medium | `MutationQueue.processQueue` | `src/lib/mutation-queue.ts` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-10** | Medium | `MutationQueue` RPC Contract | `src/lib/mutation-queue.ts` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-11** | High | `SalesService.reconcileFailedOfflineSale` | `src/lib/sales-service.ts` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-12** | High | Multi-Session PostgreSQL Concurrency | `tests/staging/postgres-concurrency-integration.test.mjs` | **BLOCKED** (Suite implemented; no PostgreSQL daemon available locally to execute) |
| **SEC-4.4.1-13** | High | `pg_policies` / `sales`, `sale_items` | `20261126`, `20261127` | **FIXED AND VERIFIED** (PGlite catalog verified) |
| **SEC-4.4.1-14** | High | `private.cancellation_idempotency` | `20261126`, `20261127` | **FIXED AND VERIFIED** (PGlite catalog verified) |
| **SEC-4.4.1-15** | Critical | `cancel_sale_atomic` cross-sale key reuse | `20261126`, `20261127`, `20261128` | **FIXED AND VERIFIED** (Single-session PGlite; multi-session `BLOCKED`) |
| **SEC-4.4.1-16** | High | `public.sales` provenance immutability | `20261126` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-17** | High | `cancel_sale_atomic` missing inventory rollback | `20261126`, `20261127`, `20261128` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-18** | High | `post_sale_atomic` & `SalesService` custom package units | `20261126`, `src/lib/sales-service.ts` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-19** | High | `post_sale_atomic` unit conversion factors | `20261126` | **FIXED AND VERIFIED** |
| **SEC-4.4.1-20** | Medium | Presentation Currency Formatting | `src/lib/currency.ts` | **FIXED AND VERIFIED** |

---

## 2. Phase 4.4.1.2 & Independent Audit Findings (`SEC-4.4.1.2-*` / `AUD-*`)

*(Reconciled from `PHASE_4_4_1_2_INDEPENDENT_SECURITY_VERIFICATION.md`. Prior inaccurate `VERIFIED` claims for `SEC-4.4.1.2-02` and `SEC-4.4.1.2-03` at `165d5b9` are corrected below.)*

| Finding ID | Mapped Audit ID | Severity | Affected Component | Phase 4.4.1.2 State (`165d5b9`) | Phase 4.4.1.3 Remediation | Final Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-4.4.1.2-03** | **AUD-A-01, AUD-A-02** | Critical | `src/lib/currency.ts`, `pricing-engine.ts`, `sales-service.ts` | Binary64 `* 100` rounding failed on `1.005`, `-1.005`, `1.015`, `1.025`, `1.035`; `toPaise(1e308)` threw `TypeError`; `-0` returned; `pricing-engine.ts` & `sales-service.ts` used `Math.round(v*100)/100`. | Rewrote `src/lib/currency.ts` with BigInt decimal parsing & PG-parity `ROUND(numeric, 2)`; wired `pricing-engine.ts`, `sales-service.ts`, `purchase-order-service.ts`, `purchase-return-service.ts`, `BillingModal.tsx`. | **FIXED AND VERIFIED** |
| **SEC-4.4.1.2-04** | **AUD-B-01** | Critical | `public.cancel_sale_atomic()`, `check_sale_item_store_consistency()` | Lacked explicit `sale_items.store_id` & `inventory_items.store_id` validation before `FOR UPDATE` locking and `UPDATE`; relied on `stock_movements` trigger. | `20261128` validates all `sale_items` and referenced `inventory_items` tenant ownership & existence BEFORE acquiring `FOR UPDATE` locks on `inventory_items` or mutating state. | **FIXED AND VERIFIED** (PGlite verified including trigger-disabled test) |
| **SEC-4.4.1.2-01** | **AUD-B-02, AUD-C-01** | High | `cancel_sale_atomic()` isolation & concurrency | `unique_violation` re-read returned `NULL` under `REPEATABLE READ`/`SERIALIZABLE`, falsely raising `42501`; `pending` rows could be returned; no multi-session PG test existed. | `20261128` raises `40001` on snapshot-invisible conflicts and `pending` rows; created `tests/staging/postgres-concurrency-integration.test.mjs`. | **PARTIALLY FIXED / BLOCKED** (SQL & PGlite `REPEATABLE READ`/`SERIALIZABLE` retry **FIXED AND VERIFIED**; multi-session TCP PG run **BLOCKED** — no local PostgreSQL daemon) |
| **SEC-4.4.1.2-02** | **AUD-D-01, AUD-D-02** | Critical | `cancel_sale_atomic`, `issue_offline_authorization_ticket`, `post_sale_atomic` | `service_role` granted `EXECUTE` on auth-only RPCs; `post_sale_atomic` fell back to `service_role` when `SESSION_USER = 'postgres'` and JWT role NULL; tests lacked `SET LOCAL ROLE`. | `20261128` revokes `service_role` `EXECUTE` from `cancel_sale_atomic` & `issue_offline_authorization_ticket`; removes NULL-JWT `postgres` fallback; `SET LOCAL ROLE` suite added. | **FIXED AND VERIFIED** (PGlite `SET LOCAL ROLE` verified; live PostgREST `authenticator` `NOT VERIFIED`) |
| **SEC-4.4.1.2-05** | **AUD-E-01** | Critical | `private` schema, `private.store_security_settings`, procurement RPCs, pricing tables | `USAGE ON SCHEMA private` granted to `authenticated`; `store_security_settings` RLS off; `PUBLIC` `EXECUTE` on GRN/return RPCs; missing `REVOKE` on pricing tables. | `20261128` revokes `USAGE ON SCHEMA private` from `authenticated`, enables+forces RLS on `store_security_settings`, revokes `PUBLIC`/`anon` on procurement RPCs & pricing tables. | **FIXED AND VERIFIED** (PGlite catalog verified) |
| **SEC-4.4.1.2-06** | **AUD-E-02** | High | Live Supabase Catalog & `pg_default_acl` / PostgREST `exposed_schemas` | Live Supabase catalog not accessible in local environment. | Upgraded `supabase/audit_rls_and_grants.sql` with pass/fail assertions & verified in PGlite PG 18.6. | **BLOCKED** (Live Supabase catalog check requires staging/prod DB credentials) |
| **SEC-4.4.1.2-07** | **AUD-F-01** | High | Audit SQL & Phase 4.4.1.2 Reports | Reports had wrong dates, non-existent test filenames, wrong counts (`201`, `11/12/8`), and inaccurate SQL claims (`ON CONFLICT DO NOTHING`, `inventory_items` forced RLS, `search_path = public, pg_temp`, `defaclnsp` typo). | Reconciled all 4 Phase 4.4.1.2 reports, fixed `supabase/audit_rls_and_grants.sql`, and produced Phase 4.4.1.3 reports grounded in observed execution output. | **FIXED AND VERIFIED** |
