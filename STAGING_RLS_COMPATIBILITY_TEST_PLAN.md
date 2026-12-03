# Smart Self — Staging RLS & Private Schema Compatibility Test Plan (Blocker C)

**Target Project:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Security Baseline:** `20261128_phase_4_4_1_3_security_remediation.sql`  
**Date:** 2026-11-25  
**Status:** Local PGlite compatibility test **PASSED (5/5)**; live staging execution **PENDING PHASE 5 APPROVAL**.

---

## 1. Private Schema & RLS Security Model Verification

1. **Schema `USAGE` Isolation:**
   - `private` schema has `USAGE` revoked from `PUBLIC`, `anon`, and `authenticated`, and granted exclusively to `service_role`.
   - Direct SQL or PostgREST calls by `authenticated` to `private.is_store_owner()`, `private.is_store_member()`, `private.has_store_role()`, or `private.member_current_email()` fail with `SQLSTATE 42501` (`permission denied for schema private`).
2. **Why RLS Policies Still Succeed for `authenticated`:**
   - RLS policy predicates on `public.*` tables reference `private.is_store_member(store_id)`, `private.is_store_owner(store_id)`, and `private.has_store_role(store_id, ...)`.
   - Those helpers have `EXECUTE` granted to `authenticated` (revoked from `PUBLIC` and `anon`) and are `SECURITY DEFINER` with `SET search_path = ''`.
   - When `authenticated` queries `public.stores`, `public.inventory_items`, `public.sales`, etc., PostgreSQL evaluates the table's attached RLS policy expression without requiring client `USAGE` on `private` for direct schema browsing, while blocking direct client invocation of `private.*`.
3. **Service-Role Execution Behavior:**
   - `service_role` has `USAGE ON SCHEMA private` and `ALL` on `private.store_security_settings`.
   - `cancel_sale_atomic` and `issue_offline_authorization_ticket` are revoked from `service_role` (interactive `authenticated` user RPCs only).
   - `post_sale_atomic`, `post_grn_receipt_atomic`, and `post_purchase_return_atomic` permit `service_role` with explicit store-member actor validation.

---

## 2. Dedicated Compatibility Test (`tests/inventory/rls-private-schema-compatibility.test.mjs`)

Created and executed locally against PGlite (`PostgreSQL 18.6 on wasm32-unknown-emscripten`) with `schema.sql` + all 18 migrations (`20261109`–`20261128`) and real `SET LOCAL ROLE` transitions:

```text
node --test tests/inventory/rls-private-schema-compatibility.test.mjs
▶ Blocker C: authenticated users retain full RLS store data access while private schema remains isolated
  ✔ 1. private schema USAGE is revoked from PUBLIC/anon/authenticated and granted only to service_role
  ✔ 2. direct SQL invocation of private helpers fails for authenticated
  ✔ 3. authenticated owner, manager, and cashier can read/write authorized Store A data via RLS
  ✔ 4. all SECURITY DEFINER functions in public and private pin search_path
✔ Blocker C: authenticated users retain full RLS store data access while private schema remains isolated
tests 5 | pass 5 | fail 0 | exit code 0
```

> [!NOTE]
> These 5 checks are verified in PGlite only. Live PostgreSQL 17 (`upnyfzqdrbshmewceuyj`) verification remains pending until Phase 5 migration execution is approved.

---

## 3. Post-Deployment Staging RLS Verification Plan (Phase 6)

After approved Phase 5 deployment on `upnyfzqdrbshmewceuyj`:
1. Execute `supabase/audit_rls_and_grants.sql` (Parts A, B, and C fail-closed `DO $$` assertions).
2. Verify `has_schema_privilege('authenticated', 'private', 'USAGE') = false` and `has_schema_privilege('service_role', 'private', 'USAGE') = true`.
3. Verify `anon` requests to `/rest/v1/stores`, `/rest/v1/inventory_items`, `/rest/v1/sales`, and `/rest/v1/rpc/cancel_sale_atomic` return `401` (`42501 permission denied`).
4. Verify authenticated staging members (`owner`, `manager`, `cashier`, `staff` in store `6729306e-d920-4dc9-9391-09989bf03c56`) can query their authorized store rows via RLS while cross-store access returns 0 rows.
