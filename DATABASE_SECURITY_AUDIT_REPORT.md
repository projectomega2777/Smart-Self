# KiranaAssist — Database Security Audit Report
## Phase 4.4.1.2 Baseline Catalog Inspection & Phase 4.4.1.3 Remediation Addendum

**Date (Updated):** 2026-11-25 (Reconciling original Phase 4.4.1.2 report dated 2026-11-22 prior to `20261127` / `165d5b9`)  
**Target Architecture:** Supabase PostgreSQL / RLS Hardening  
**Catalog Evidence Environment:** `@electric-sql/pglite` v0.5.16 (`PostgreSQL 18.6 on wasm32-unknown-emscripten`), executing `supabase/schema.sql` and migrations `20261109`–`20261128`.  
**Live Supabase Staging / Production Catalog Status:** **`NOT VERIFIED`** (No live Supabase CLI, `DATABASE_URL`, or staging/production credentials exist in the local verification environment).

---

## 1. Executive Summary

> **Audit Scope Correction (Remediation G):** Earlier revisions of this document claimed a zero-assumption catalog audit without recording the database version, environment identifier, or raw catalog output, and omitted catalog gaps present at checkpoint `165d5b9` (`20261127`). This updated report separates verified PGlite catalog evidence from unverified live Supabase checks and documents both the Phase 4.4.1.2 state (`165d5b9`) and the Phase 4.4.1.3 remediations (`20261128`).

Key catalog findings and remediation status:
1. **Cancellation Concurrency, Tenant Isolation & Idempotency:** Pre-mutation key reservation in `private.cancellation_idempotency` was introduced in `20261127`. In `20261128`, `public.cancel_sale_atomic()` was hardened to explicitly validate `sale_items.store_id = p_store_id` and `inventory_items.store_id = p_store_id` BEFORE acquiring `FOR UPDATE` row locks or modifying inventory, and to raise `40001` (`serialization_failure`) if a concurrently committed idempotency row is invisible under `REPEATABLE READ` / `SERIALIZABLE` isolation.
2. **Execution Context & Grant Alignment:** `20261127` removed `CURRENT_USER = 'anon'` in `post_sale_atomic()`. However, `20261127` still granted `EXECUTE` to `service_role` on `cancel_sale_atomic()` and `issue_offline_authorization_ticket()` despite requiring `auth.uid()`, and allowed `SESSION_USER IN ('postgres', 'supabase_admin')` when JWT role was NULL. `20261128` revokes `service_role` `EXECUTE` from `cancel_sale_atomic()` and `issue_offline_authorization_ticket()` and removes the unauthenticated `postgres`/`supabase_admin` NULL-JWT fallback in `post_sale_atomic()`.
3. **`private` Schema & Sensitive Table/Function Hardening:** `20261124`/`20261125` granted `USAGE ON SCHEMA private TO authenticated`, `private.store_security_settings` lacked RLS, `post_grn_receipt_atomic` / `post_purchase_return_atomic` retained `PUBLIC` `EXECUTE`, and `product_price_tiers` / `store_pricing_policies` lacked explicit `REVOKE ALL FROM PUBLIC, anon`. `20261128` resolves all four catalog gaps in the PGlite schema.

---

## 2. Database Security Audit Matrix (Post-`20261128` PGlite Catalog)

| Object | Security Property | Phase 4.4.1.2 State (`165d5b9`) | Phase 4.4.1.3 State (`20261128`) | Catalog Verification Source (PGlite PG 18.6) | Live Supabase Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `public.sales` | RLS & Force RLS | `relrowsecurity = true`, `relforcerowsecurity = true` | `true`, `true` | `pg_class` via `audit_rls_and_grants.sql` | **NOT VERIFIED** |
| `public.sales` | Policies & Grants | `sales_select_policy` (`authenticated`); `SELECT` only | Unchanged (`SELECT` only) | `pg_policies`, `table_privileges` | **NOT VERIFIED** |
| `public.sale_items` | RLS & Force RLS | `true`, `true` | `true`, `true` | `pg_class` | **NOT VERIFIED** |
| `public.stock_movements` | RLS, Force RLS & Policies | `true`, `true`; `stock_movements_insert_policy` dropped | Unchanged (`SELECT` only) | `pg_class`, `pg_policies` | **NOT VERIFIED** |
| `public.offline_authorization_tickets` | RLS, Force RLS & Grants | `true`, `true`; 0 policies; `REVOKE ALL` client roles | Unchanged | `pg_class`, `pg_policies`, `table_privileges` | **NOT VERIFIED** |
| `public.inventory_items` | RLS & Force RLS | `relrowsecurity = true`, `relforcerowsecurity = false` | `true`, `false` (intentional; triggers/memberships) | `pg_class` (corrected from prior inaccurate claim) | **NOT VERIFIED** |
| `public.product_price_tiers` | Table Grants | No explicit `REVOKE` from `PUBLIC`/`anon` | `REVOKE ALL FROM PUBLIC, anon`; CRUD to `authenticated` | `information_schema.table_privileges` | **NOT VERIFIED** |
| `public.store_pricing_policies` | Table Grants & Policy | No explicit `REVOKE` from `PUBLIC`/`anon` | `REVOKE ALL FROM PUBLIC, anon`; explicit `WITH CHECK` | `table_privileges`, `pg_policies` | **NOT VERIFIED** |
| `schema private` | Client `USAGE` | **`USAGE` granted to `authenticated`** (Regression) | `REVOKE ALL FROM PUBLIC, anon, authenticated` | `has_schema_privilege('authenticated', 'private', 'USAGE') = false` | **NOT VERIFIED** |
| `private.cancellation_idempotency` | RLS & Force RLS | `true`, `true`; `REVOKE ALL` client roles | Unchanged | `pg_class`, `table_privileges` | **NOT VERIFIED** |
| `private.store_security_settings` | RLS & Force RLS | **`relrowsecurity = false`, `relforcerowsecurity = false`** (Gap) | `true`, `true`; `REVOKE ALL` client roles | `pg_class` | **NOT VERIFIED** |
| `public.cancel_sale_atomic` | Grants & Tenant Checks | `service_role` granted despite `auth.uid()` check; no pre-lock item tenant check | `service_role` revoked; explicit pre-lock tenant checks & `40001` isolation safety | `pg_proc`, `SET LOCAL ROLE` tests | **NOT VERIFIED** |
| `public.issue_offline_authorization_ticket` | Grants | `service_role` granted despite `auth.role() = 'authenticated'` check | `service_role` revoked (`authenticated` only) | `pg_proc`, `SET LOCAL ROLE` tests | **NOT VERIFIED** |
| `public.post_sale_atomic` | Identity & Grants | Implicit `postgres` fallback when JWT role NULL | `authenticated` + verified `service_role` (no NULL-JWT `postgres` fallback) | `pg_proc`, `SET LOCAL ROLE` tests | **NOT VERIFIED** |
| `public.post_grn_receipt_atomic`, `post_purchase_return_atomic` | Routine Grants | **`PUBLIC` `EXECUTE` enabled** (Gap) | `REVOKE ALL FROM PUBLIC, anon`; `authenticated, service_role` | `has_function_privilege` | **NOT VERIFIED** |
| All `SECURITY DEFINER` routines | `search_path` Pinning | `search_path=""` (17 routines) | `search_path=""` (all `SECURITY DEFINER` routines) | `pg_proc.proconfig` | **NOT VERIFIED** |

---

## 3. Concurrency Lock Ordering & Deadlock Prevention Analysis

To eliminate deadlock potential across concurrent transactions, `cancel_sale_atomic()` and `post_sale_atomic()` follow compatible lock acquisition orderings:

```
cancel_sale_atomic():
  Tier 1: private.cancellation_idempotency (PK: idempotency_key)
     ▼
  Tier 2: public.sales (PK: id, FOR UPDATE)
     ▼
  [Non-locking tenant & existence pre-validation across sale_items and inventory_items]
     ▼
  Tier 3: public.inventory_items (PK: id, ORDER BY inventory_item_id ASC, FOR UPDATE)

post_sale_atomic():
  Tier 0: public.offline_authorization_tickets (if offline ticket provided, FOR UPDATE)
     ▼
  Tier 1: public.sales (INSERT unique id / idempotency_key)
     ▼
  Tier 2: public.inventory_items (PK: id, ORDER BY id ASC, FOR UPDATE)
     ▼
  Tier 3: public.product_price_tiers (FOR SHARE)
```

---

## 4. Environment & Verification Boundaries

- **PGlite Environment:** `PostgreSQL 18.6 (PGlite 0.5.16) on wasm32-unknown-emscripten` (single-threaded WASM; cannot test multi-session lock contention or live Supabase `pg_default_acl` / PostgREST `exposed_schemas`).
- **Live Supabase Catalog & Multi-Session PostgreSQL:** Explicitly **`NOT VERIFIED`** in this environment (`TEST_DATABASE_URL`, `DATABASE_URL`, and Supabase credentials are not present). Execute `supabase/audit_rls_and_grants.sql` and `tests/staging/postgres-concurrency-integration.test.mjs` against a dedicated staging PostgreSQL/Supabase instance before any production release decision.
