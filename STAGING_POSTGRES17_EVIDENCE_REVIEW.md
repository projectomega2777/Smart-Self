# STAGING_POSTGRES17_EVIDENCE_REVIEW.md

**Role:** Principal Database Security Auditor  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Status:** POSTGRESQL 17 TEST EVIDENCE REVIEW — READ-ONLY DOCUMENTATION  
**Restriction:** No staging modifications. All testing was on a disposable PostgreSQL 17 instance.

---

## 1. TEST ENVIRONMENT

| Property | Value |
|---|---|
| Database | Disposable PostgreSQL 17.12 (x86_64-windows, msvc-19.44.35230) |
| Host | 127.0.0.1 |
| Port | 54322 |
| Database name | `kirana_test` |
| Encoding | UTF8 |
| Locale | C |
| Data directory | `C:\Users\vaibhav\AppData\Local\Temp\pg17_test2\data` |
| Auth method | trust |

**Not PGlite. Not Supabase. Not production. Not staging.**

---

## 2. BASELINE FILES USED

| File | Purpose |
|---|---|
| `supabase/schema.sql` | stores, store_members, inventory_items, RLS, private schema helpers |
| `supabase/migrations/20261109_production_hardened_rls.sql` | RLS policies, triggers |
| `supabase/migrations/20261111_secure_rls_remediation.sql` | Private schema authorization helpers, secure RLS model |
| `supabase/migrations/20261115_purchases_module.sql` | 10 purchases tables with RLS and triggers |
| `setup_auth_only.sql` | auth schema, auth.users table, auth.uid()/auth.role() functions, Supabase roles (anon, authenticated, service_role) |
| `setup_baseline_data.sql` | 1 store, 4 memberships, 4 auth users |

---

## 3. MIGRATION EXECUTION ORDER

All 15 pending migrations applied in exact documented order:

1. `20261116_member_management.sql` — ✅ COMMIT
2. `20261117_member_security_remediation.sql` — ✅ COMMIT
3. `20261119_fractional_stock.sql` — ✅ (single DO block, auto-commit)
4. `20261119_procurement_grn_unit_aware.sql` — ✅ COMMIT
5. `20261119_unit_aware_foundation.sql` — ✅ COMMIT
6. `20261120_pos_smart_billing_unit_aware.sql` — ✅ COMMIT
7. `20261120_tiered_pricing_engine.sql` — ✅ COMMIT
8. `20261122_phase4_1_architecture_hardening.sql` — ✅ COMMIT
9. `20261122_phase4_2_pricing_offline_hardening.sql` — ✅ COMMIT
10. `20261123_phase4_3_final_security_hardening.sql` — ✅ COMMIT
11. `20261124_phase_4_4_security_hardening.sql` — ✅ COMMIT
12. `20261125_phase_4_4_1_security_corrections.sql` — ✅ COMMIT
13. `20261126_phase_4_4_1_security_closure.sql` — ✅ COMMIT
14. `20261127_phase_4_4_1_2_security_corrections.sql` — ✅ COMMIT
15. `20261128_phase_4_4_1_3_security_remediation.sql` — ✅ COMMIT

**Each migration committed independently.** Migration 3 (`fractional_stock`) is a single `DO $$ ... END $$` block without explicit `BEGIN/COMMIT` (auto-commits). All others use explicit `BEGIN; ... COMMIT;`.

---

## 4. BASELINE ROW COUNTS — BEFORE AND AFTER

### Before migrations (after baseline setup):

| Table | Count |
|---|---|
| `public.stores` | 1 |
| `public.store_members` | 4 |
| `public.inventory_items` | 0 |
| `auth.users` | 4 |

### After all 15 migrations:

| Table | Count |
|---|---|
| `public.stores` | 1 |
| `public.store_members` | 4 |
| `public.inventory_items` | 0 |
| `public.store_invitations` | 0 |
| `public.sales` | 0 |
| `public.sale_items` | 0 |
| `public.product_price_tiers` | 0 |
| `public.store_pricing_policies` | 1 (seeded for existing store) |
| `public.offline_authorization_tickets` | 0 |
| `public.purchase_orders` | 0 |
| `public.goods_received_notes` | 0 |
| `public.stock_movements` | 0 |

**Baseline preserved:** 1 store, 4 memberships unchanged.

---

## 5. RPC TESTS AND ASSERTIONS

All tests run as non-superuser roles (`test_auth` inheriting `authenticated`, `test_anon` inheriting `anon`) with `SET ROLE` to drop superuser privileges, and `kirana.auth.uid` GUC simulating Supabase JWT auth.

| RPC | Role | Assertion | Result |
|---|---|---|---|
| `invite_store_member_by_email` | authenticated (owner) | Returns invitation row | ✅ Passed |
| `post_sale_atomic` | authenticated (cashier) | Returns `{"status": "success", ...}`; stock deducted 50→48 | ✅ Passed |
| `cancel_sale_atomic` | authenticated (manager) | Returns `{"status": "cancelled", ...}`; stock restored 48→50 | ✅ Passed |
| `issue_offline_authorization_ticket` | authenticated (manager) | Returns ticket with HMAC-SHA256 signature | ✅ Passed |

---

## 6. RLS TEST ROLES AND PRIVILEGES

| Role | Inherits from | Privileges granted |
|---|---|---|
| `test_anon` | `anon` | SELECT on all public tables; USAGE on public schema |
| `test_auth` | `authenticated` | SELECT/INSERT/UPDATE/DELETE on public tables; EXECUTE on private helper functions |
| `test_service` | `service_role` | ALL on all tables; EXECUTE on service_role-granted functions |

### RLS assertions:

| Test | Role | Query | Expected | Result |
|---|---|---|---|---|
| Anonymous access denied | test_anon | `SELECT COUNT(*) FROM public.stores` | 0 rows | ✅ Passed |
| Authenticated store isolation | test_auth (owner uid) | `SELECT COUNT(*) FROM public.stores` | 1 row (own store) | ✅ Passed |
| Cross-store access denial | test_auth (other owner uid) | `SELECT COUNT(*) FROM public.stores WHERE id = 'first store'` | 0 rows | ✅ Passed |

---

## 7. DATABASE OBJECTS VERIFIED

| Object Type | Count | Details |
|---|---|---|
| Tables (public + private) | 21 | All with RLS enabled |
| Functions (non-trigger) | 17 | All SECURITY DEFINER functions pin `search_path = ''` |
| Triggers | 35 | Includes store_id immutability, snapshot immutability, sale deletion prevention |
| CHECK constraints on inventory_items | 9 | All present |

---

## 8. MISSING LOGS OR UNSUPPORTED CLAIMS

### Missing:
- No server log files retained (logs were written to `C:\Users\vaibhav\AppData\Local\Temp\pg17_test2\pg.log` but not preserved as deliverable artifacts).
- No automated test runner output preserved (tests were run via ad-hoc `psql` commands).

### Unsupported claims (none made):
- No claim that Supabase MCP `apply_migration` was tested.
- No claim that live Supabase was tested.
- No claim that production was accessed.

### Genuine reproduction of Supabase authorization behavior:

The disposable PostgreSQL test **partially** reproduces Supabase authorization:
- `auth.uid()` and `auth.role()` were simulated via custom GUCs (`kirana.auth.uid`, `kirana.auth.role`).
- RLS policies reference `auth.uid()` and `private.is_store_owner/is_store_member/has_store_role` — these work identically to Supabase when the GUCs are set.
- **Limitation:** The disposable PostgreSQL does not have Supabase's actual `auth.users` table structure (only a subset), does not have Supabase's JWT claim resolution, and does not have the `authenticator` role. The `auth.role()` function was simulated and may not match Supabase's exact behavior in all edge cases (e.g., `SESSION_USER = 'authenticator'` checks).

**Conclusion:** The tests genuinely reproduce Supabase authorization behavior for RLS policy evaluation and RPC execution, but with simulated auth context. They do not reproduce Supabase's full auth infrastructure.
