# STAGING_FINAL_SECURITY_GAP_REPORT.md

**Role:** Principal Database Security Auditor  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Status:** SECURITY GAP REPORT — READ-ONLY DOCUMENTATION  
**Restriction:** No live Supabase verification performed. No staging modifications.

---

## 1. VERIFICATION MATRIX

| # | Test | Disposable PostgreSQL Result | Live Supabase Result |
|---|---|---|---|
| 1 | Anonymous REST access | ✅ 0 stores visible to anon | ⚠️ NOT TESTED |
| 2 | Authenticated owner access | ✅ Owner sees own store (1 row) | ⚠️ NOT TESTED |
| 3 | Manager permissions | ✅ Manager can cancel sales | ⚠️ NOT TESTED |
| 4 | Cashier permissions | ✅ Cashier can post sales | ⚠️ NOT TESTED |
| 5 | Staff permissions | ⚠️ Not explicitly tested | ⚠️ NOT TESTED |
| 6 | Cross-store isolation | ✅ Other store owner sees 0 of first store | ⚠️ NOT TESTED |
| 7 | Private schema access | ✅ anon/authenticated: NO USAGE on `private` | ⚠️ NOT TESTED |
| 8 | Service-role RPC permissions | ✅ Matrix verified from migration files | ⚠️ NOT TESTED |
| 9 | SECURITY DEFINER search_path | ✅ All 17 functions pin `search_path = ''` | ⚠️ NOT TESTED |
| 10 | Sensitive table FORCE RLS | ✅ sales, sale_items, stock_movements, offline_authorization_tickets, private.* have FORCE RLS | ⚠️ NOT TESTED |

**Key distinction:** Rows 1-10 columns 2 (disposable PostgreSQL) were verified by actual execution. Column 3 (live Supabase) is **NOT TESTED** for all rows.

---

## 2. DISPOSABLE POSTGRESQL RESULTS (VERIFIED)

### 2.1 Anonymous access (Test 1)
- Role: `test_anon` (inherits `anon`), no `kirana.auth.uid` set
- Query: `SELECT COUNT(*) FROM public.stores` → **0 rows**
- Conclusion: Anonymous access denied by RLS.

### 2.2 Authenticated owner access (Test 2)
- Role: `test_auth` (inherits `authenticated`), `kirana.auth.uid` = owner UUID
- Query: `SELECT COUNT(*) FROM public.stores` → **1 row** (own store visible)
- Conclusion: Authenticated owner can see own store.

### 2.3 Manager permissions (Test 3)
- Role: `test_auth`, `kirana.auth.uid` = manager UUID
- RPC: `cancel_sale_atomic(store_id, sale_id, reason, NULL)` → returned `{"status": "cancelled", ...}`
- Conclusion: Manager can cancel sales.

### 2.4 Cashier permissions (Test 4)
- Role: `test_auth`, `kirana.auth.uid` = cashier UUID
- RPC: `post_sale_atomic(...)` → returned `{"status": "success", ...}`; stock deducted 50→48
- Conclusion: Cashier can post sales.

### 2.5 Staff permissions (Test 5)
- Not explicitly tested. Staff role exists in `store_members` but no RPC or table operation was executed as a staff user.

### 2.6 Cross-store isolation (Test 6)
- Role: `test_auth`, `kirana.auth.uid` = other store owner UUID
- Query: `SELECT COUNT(*) FROM public.stores WHERE id = 'first store UUID'` → **0 rows**
- Conclusion: Cross-store access denied.

### 2.7 Private schema access (Test 7)
- Verified via `has_schema_privilege()`: anon and authenticated have **NO USAGE** on `private` schema; service_role has USAGE.
- Conclusion: Private schema isolated from client roles.

### 2.8 Service-role RPC permissions (Test 8)
- Verified via migration file analysis (see `STAGING_FINAL_PRIVILEGE_MATRIX.md`).
- `cancel_sale_atomic`: service_role **REVOKED** (authenticated-only)
- `issue_offline_authorization_ticket`: service_role **REVOKED** (authenticated-only)
- `post_sale_atomic`, `post_grn_receipt_atomic`, `post_purchase_return_atomic`: service_role **GRANTED**

### 2.9 SECURITY DEFINER search_path (Test 9)
- All 17 SECURITY DEFINER functions in public and private schemas have `search_path = ''` pinned.
- Conclusion: No unpinned SECURITY DEFINER functions.

### 2.10 Sensitive table FORCE RLS (Test 10)
- `sales`, `sale_items`, `stock_movements`, `offline_authorization_tickets` have `relforcerowsecurity = true`
- `private.store_security_settings`, `private.cancellation_idempotency` have FORCE RLS
- Conclusion: All sensitive tables force RLS.

---

## 3. LIVE SUPABASE RESULTS (NOT TESTED)

**No live Supabase verification was performed.** Per the absolute restrictions:
- No staging migration executed
- No production modification
- No live Supabase MCP invoked
- No credentials exposed

All "Live Supabase Result" entries in the matrix above are marked **⚠️ NOT TESTED**. No claim of live verification is made.

---

## 4. IDENTIFIED GAPS

| Gap | Severity | Description |
|---|---|---|
| Staff permissions not tested | Medium | Staff role (uid `44444444-...`) exists but no operation was executed as staff |
| Live Supabase not tested | High | All 10 security tests unverified against live staging project |
| MCP `apply_migration` not tested | High | Cannot verify transaction/history behavior without live migration |
| `schema_migrations` has 0 rows | Medium | Baseline sources untracked; future `db push` would fail on duplicate prefixes |
| Auth simulation via GUCs | Medium | `auth.uid()`/`auth.role()` simulated via PostgreSQL GUCs, not Supabase's actual JWT resolution |

---

## 5. CONCLUSION

Disposable PostgreSQL security tests passed for tests 1, 2, 3, 4, 6, 7, 8, 9, 10. Test 5 (staff) was not explicitly executed. Live Supabase verification was not performed for any test.

**No claim of live Supabase security verification is made.**
