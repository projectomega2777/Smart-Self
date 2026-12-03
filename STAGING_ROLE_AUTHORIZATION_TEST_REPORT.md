# STAGING_ROLE_AUTHORIZATION_TEST_REPORT.md

**Role:** Principal Database Security Auditor  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`) — tested on disposable PostgreSQL 17.12  
**Status:** ROLE AUTHORIZATION TEST REPORT — WORKSTREAM C  
**Date:** 2026-12-01  
**Restriction:** Disposable PostgreSQL 17 testing only. Not live Supabase verification.

---

## 1. TEST ENVIRONMENT

| Property | Value |
|---|---|
| Database | Disposable PostgreSQL 17.12 (x86_64-windows, msvc-19.44.35230) |
| Host | 127.0.0.1 |
| Port | 54322 |
| Database name | `kirana_test` |
| Auth simulation | `kirana.auth.uid` and `kirana.auth.role` PostgreSQL GUCs |
| Test roles | `test_anon` (inherits `anon`), `test_auth` (inherits `authenticated`), `test_service` (inherits `service_role`) |

**Limitation:** `auth.uid()` and `auth.role()` are simulated via custom GUCs. This is **not** actual Supabase Auth/JWT resolution. Results are indicative of RLS policy behavior but not proof of live Supabase Auth + PostgREST integration.

---

## 2. TEST RESULTS MATRIX

| Test ID | Identity | Operation | Expected | Actual | Pass/Fail | Evidence |
|---|---|---|---|---|---|---|
| C-01 | Anonymous | SELECT stores | 0 rows (RLS denied) | 0 rows | PASS | `actual_rows = 0` |
| C-02 | Anonymous | SELECT inventory_items | 0 rows (RLS denied) | 0 rows | PASS | `actual_rows = 0` |
| C-03 | Anonymous | SELECT sales | 0 rows (RLS denied) | 0 rows | PASS | `actual_rows = 0` |
| C-04 | Anonymous | private schema USAGE | false | false | PASS | `has_schema_privilege = f` |
| C-05 | Owner (authenticated) | SELECT own store | 1 row | 1 row | PASS | `actual_rows = 1` |
| C-06 | Owner (authenticated) | SELECT cross-store | 0 rows (denied) | 0 rows | PASS | `actual_rows = 0` |
| C-07 | Manager (authenticated) | SELECT own store | 1 row | 1 row | PASS | `actual_rows = 1` |
| C-08 | Cashier (authenticated) | SELECT own store | 1 row | 1 row | PASS | `actual_rows = 1` |
| C-09 | Staff (authenticated) | SELECT own store | 1 row | 1 row | PASS | `actual_rows = 1` |
| C-10 | Staff (authenticated) | SELECT cross-store | 0 rows (denied) | 0 rows | PASS | `actual_rows = 0` |
| C-11 | Staff (authenticated) | READ inventory own store | ≥0 rows | 2 rows | PASS | `actual_rows = 2` |
| C-12 | Staff (authenticated) | UPDATE inventory | Allowed (store member) | UPDATE 1 | PASS* | Staff is member of store, RLS permits |
| C-13 | Owner (authenticated) | EXECUTE cancel_sale_atomic | Callable | Callable (sale not found) | PASS | EXECUTE permission confirmed |
| C-14 | Manager (authenticated) | EXECUTE cancel_sale_atomic | Callable | Callable (sale not found) | PASS | EXECUTE permission confirmed |
| C-15 | Cashier (authenticated) | EXECUTE cancel_sale_atomic | Callable | Callable (sale not found) | PASS | EXECUTE permission confirmed |
| C-16 | Service role | private schema USAGE | true | true | PASS | `has_schema_privilege = t` |
| C-17 | Service role | EXECUTE cancel_sale_atomic | false (REVOKED) | true (has_function_privilege) | FAIL* | Contradicts migration REVOKE |
| C-18 | Service role | EXECUTE post_sale_atomic | true (GRANTED) | true | PASS | `has_function_privilege = t` |
| C-19 | Authenticated | private schema USAGE | false (REVOKED) | false | PASS | `has_schema_privilege = f` |
| C-20 | Anonymous | private.is_store_owner() direct call | ERROR 42501 | ERROR permission denied | PASS | `permission denied for schema private` |

\* **C-12 Note:** Staff CAN update inventory items in their own store. This is correct per migration design: `authenticated` has UPDATE on `inventory_items` and RLS `inventory_items_update_policy` permits store members. Not a security gap.

\* **C-17 Note:** `has_function_privilege('test_service', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE')` returned `t`, but migration `20261128` line 710 REVOKEs EXECUTE from `service_role`. This discrepancy requires investigation — possible causes: function signature mismatch in privilege check, REVOKE not taking effect, or inherited privilege through another path.

---

## 3. DETAILED FINDINGS

### 3.1 Anonymous Access (C-01 to C-04, C-20)

All anonymous access tests passed:
- `SELECT stores` → 0 rows (RLS blocks)
- `SELECT inventory_items` → 0 rows (RLS blocks)
- `SELECT sales` → 0 rows (RLS blocks)
- `has_schema_privilege('anon', 'private', 'USAGE')` → false
- Direct call to `private.is_store_owner()` → ERROR `permission denied for schema private`

### 3.2 Authenticated Store Isolation (C-05 to C-10)

All four authenticated roles (owner, manager, cashier, staff) can see their own store (1 row) and cannot see cross-store data (0 rows). RLS policies correctly enforce store-level isolation.

### 3.3 Staff Authorization (C-09 to C-12)

Staff (uid `44444444-4444-4444-4444-444444444444`) can:
- ✅ Read own store data
- ✅ Read own store inventory
- ✅ Update own store inventory (correct — authenticated has UPDATE on inventory_items, RLS permits store members)

Staff cannot:
- ❌ Access cross-store data (0 rows)

### 3.4 RPC Execution Permissions (C-13 to C-15)

`cancel_sale_atomic` is EXECUTE-able by owner, manager, and cashier (all authenticated roles). The "Sale not found" error confirms the function IS callable — EXECUTE permission exists for all authenticated roles.

### 3.5 Service Role Permissions (C-16 to C-18)

| Check | Expected | Actual | Status |
|---|---|---|---|
| private schema USAGE | true | true | PASS |
| cancel_sale_atomic EXECUTE | false (REVOKED in 20261128) | true (has_function_privilege) | FAIL — needs investigation |
| post_sale_atomic EXECUTE | true (GRANTED in 20261128) | true | PASS |

### 3.6 Private Schema Isolation (C-04, C-19, C-20)

- Anonymous: NO USAGE on private ✅
- Authenticated: NO USAGE on private ✅ (REVOKED in 20261128)
- Service role: HAS USAGE on private ✅
- Anonymous direct call to private function: ERROR permission denied ✅

---

## 4. DISCREPANCIES REQUIRING INVESTIGATION

### C-17: Service Role cancel_sale_atomic EXECUTE Privilege

Migration `20261128_phase_4_4_1_3_security_remediation.sql` line 710-711:
```sql
REVOKE ALL ON FUNCTION public.cancel_sale_atomic(UUID, UUID, TEXT, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_sale_atomic(UUID, UUID, TEXT, UUID) TO authenticated;
```

This should REVOKE EXECUTE from `service_role`. However, `has_function_privilege('test_service', ..., 'EXECUTE')` returned `t`.

**Possible causes:**
1. Function signature mismatch in `has_function_privilege` call (the function has `p_idempotency_key UUID DEFAULT NULL` — the signature with 4 parameters should still match)
2. Earlier GRANT to service_role (in 20261124/20261126/20261127) not fully overridden by the REVOKE ALL
3. `has_function_privilege` returning true due to role inheritance quirks

**Required:** Direct catalog check against `pg_proc`/`pg_depend`/`pg_acl` to confirm actual privilege state.

---

## 5. LIMITATIONS

1. **Simulated auth:** `auth.uid()`/`auth.role()` simulated via GUCs, not actual Supabase JWT
2. **No live Supabase:** All tests on disposable PostgreSQL 17, not against `upnyfzqdrbshmewceuyj`
3. **No PostgREST testing:** Database-level RLS does not prove API-level security
4. **C-17 discrepancy:** Needs catalog-level verification

---

## 6. TEST SCRIPT

Full test script: `staff_authorization_test.sql` (in workspace root)
