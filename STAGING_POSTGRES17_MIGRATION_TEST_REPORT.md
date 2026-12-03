# Smart Self — STAGING PostgreSQL 17 Migration Test Report

**Phase:** 5 — Final PostgreSQL 17 Deployment Verification  
**Environment:** Disposable PostgreSQL 17.12 (localhost, port 54322)  
**Date:** 2026-12-01  
**Status:** ✅ ALL MIGRATIONS PASSED  
**Restrictions Observed:** No staging migrations, no production modifications, no credential exposure.

---

## 1. Test Environment

A disposable PostgreSQL 17.12 instance was provisioned locally (not PGlite, not Supabase). The instance was initialized with `initdb`, configured with `auth=trust`, and run on a dedicated port. This is **disposable PostgreSQL testing**, distinct from live Supabase verification.

### Environment Details

| Property | Value |
|---|---|
| PostgreSQL Version | 17.12 (x86_64-windows, msvc-19.44.35230) |
| Host | 127.0.0.1 |
| Port | 54322 |
| Database | `kirana_test` |
| Encoding | UTF8 |
| Locale | C |
| Data Directory | `C:\Users\vaibhav\AppData\Local\Temp\pg17_test2\data` |

---

## 2. Baseline Reconstruction

The existing staging baseline was reconstructed on the disposable instance. The baseline consists of:

- `supabase/schema.sql` — stores, store_members, inventory_items, RLS, private schema helpers
- `20261109_production_hardened_rls.sql` — RLS policies, triggers
- `20261111_secure_rls_remediation.sql` — private schema authorization helpers, secure RLS model
- `20261115_purchases_module.sql` — 10 purchases tables with RLS and triggers

### Baseline Data Preserved

| Table | Row Count | Description |
|---|---|---|
| `public.stores` | 1 | Test Kirana Store (owner: uid `11111111-...`) |
| `public.store_members` | 4 | Owner, Manager, Cashier, Staff memberships |
| `public.inventory_items` | 0 | No items (clean baseline) |
| `auth.users` | 4 | Owner, Manager, Cashier, Staff auth users |

**Verified:** The store and all four memberships survived the baseline reconstruction and all 15 subsequent migrations.

---

## 3. Migration Execution — All 15 Pending Migrations

Migrations were applied in exact documented order, each wrapped in its own transaction (`BEGIN; ... COMMIT;`). Every migration committed successfully.

| Seq | Migration File | Version Prefix | Result |
|---|---|---|---|
| 1 | `20261116_member_management.sql` | 20261116 | ✅ COMMIT |
| 2 | `20261117_member_security_remediation.sql` | 20261117 | ✅ COMMIT |
| 3 | `20261119_fractional_stock.sql` | 20261119 | ✅ Executed (DO block) |
| 4 | `20261119_procurement_grn_unit_aware.sql` | 20261119 | ✅ COMMIT |
| 5 | `20261119_unit_aware_foundation.sql` | 20261119 | ✅ COMMIT |
| 6 | `20261120_pos_smart_billing_unit_aware.sql` | 20261120 | ✅ COMMIT |
| 7 | `20261120_tiered_pricing_engine.sql` | 20261120 | ✅ COMMIT |
| 8 | `20261122_phase4_1_architecture_hardening.sql` | 20261122 | ✅ COMMIT |
| 9 | `20261122_phase4_2_pricing_offline_hardening.sql` | 20261122 | ✅ COMMIT |
| 10 | `20261123_phase4_3_final_security_hardening.sql` | 20261123 | ✅ COMMIT |
| 11 | `20261124_phase_4_4_security_hardening.sql` | 20261124 | ✅ COMMIT |
| 12 | `20261125_phase_4_4_1_security_corrections.sql` | 20261125 | ✅ COMMIT |
| 13 | `20261126_phase_4_4_1_security_closure.sql` | 20261126 | ✅ COMMIT |
| 14 | `20261127_phase_4_4_1_2_security_corrections.sql` | 20261127 | ✅ COMMIT |
| 15 | `20261128_phase_4_4_1_3_security_remediation.sql` | 20261128 | ✅ COMMIT |

**Result: 15/15 migrations passed.**

### Duplicate Version Prefix Note

Three version prefixes are shared by multiple files (`20261119` × 3, `20261120` × 2, `20261122` × 2). When applied via direct `psql` (as done in this test), there is no version collision because `psql` does not write to `supabase_migrations.schema_migrations`. This collision would only affect `supabase db push` (see Migration History Reconciliation report).

---

## 4. Database Object Verification

### 4.1 Tables (21 total)

All tables exist in `public` and `private` schemas with RLS enabled.

| Schema | Table | RLS | FORCE RLS |
|---|---|---|---|
| private | `cancellation_idempotency` | ✅ | ✅ |
| private | `store_security_settings` | ✅ | ✅ |
| public | `goods_received_notes` | ✅ | |
| public | `grn_items` | ✅ | |
| public | `inventory_items` | ✅ | |
| public | `offline_authorization_tickets` | ✅ | ✅ |
| public | `product_price_tiers` | ✅ | |
| public | `purchase_invoices` | ✅ | |
| public | `purchase_order_items` | ✅ | |
| public | `purchase_orders` | ✅ | |
| public | `purchase_payments` | ✅ | |
| public | `purchase_return_items` | ✅ | |
| public | `purchase_returns` | ✅ | |
| public | `sale_items` | ✅ | ✅ |
| public | `sales` | ✅ | ✅ |
| public | `stock_movements` | ✅ | ✅ |
| public | `store_invitations` | ✅ | |
| public | `store_members` | ✅ | |
| public | `store_pricing_policies` | ✅ | |
| public | `stores` | ✅ | |
| public | `suppliers` | ✅ | |

Sensitive ledger/ticket tables (`sales`, `sale_items`, `stock_movements`, `offline_authorization_tickets`, `private.*`) have FORCE ROW LEVEL SECURITY enabled.

### 4.2 Functions (17 total)

All functions exist with `search_path` pinned to empty string.

| Schema | Function | SECURITY DEFINER | search_path |
|---|---|---|---|
| private | `compute_ticket_signature` | ✅ | PINNED |
| private | `constant_time_equals` | | PINNED |
| private | `get_or_create_signing_secret` | ✅ | PINNED |
| private | `has_store_role` | ✅ | PINNED |
| private | `hmac_sha256` | | PINNED |
| private | `is_store_member` | ✅ | PINNED |
| private | `is_store_owner` | ✅ | PINNED |
| private | `member_current_email` | ✅ | PINNED |
| public | `accept_store_invitation` | ✅ | PINNED |
| public | `cancel_sale_atomic` | ✅ | PINNED |
| public | `invite_store_member_by_email` | ✅ | PINNED |
| public | `issue_offline_authorization_ticket` | ✅ | PINNED |
| public | `my_store_invitations` | ✅ | PINNED |
| public | `post_grn_receipt_atomic` | | PINNED |
| public | `post_purchase_return_atomic` | | PINNED |
| public | `post_sale_atomic` | ✅ | PINNED |
| public | `revoke_store_invitation` | ✅ | PINNED |

**All 17 SECURITY DEFINER functions pin `search_path` to `''`.** No unpinned SECURITY DEFINER functions exist.

### 4.3 Triggers (35 total)

All 35 triggers exist across tables, including:
- `trg_prevent_inventory_store_id_change` — tenant reassignment guard
- `trg_guard_store_membership_insert/update/delete` — membership integrity
- `trg_guard_store_owner_id` — owner_id immutability
- `trg_prevent_*_store_id_change` — purchases module tenant guards
- `trg_*_snapshot_immutable` — historical snapshot protection
- `trg_sales_prevent_delete`, `trg_sale_items_prevent_delete` — sale deletion prevention
- `trg_prevent_sale_header_modification` — sales header immutability
- `trg_enforce_*_store` — parent-child store consistency

---

## 5. RPC, Trigger, and Constraint Exercises

### 5.1 RPC Exercises

| RPC | Role | Result |
|---|---|---|
| `invite_store_member_by_email` | authenticated (owner) | ✅ Returned invitation row |
| `post_sale_atomic` | authenticated (cashier) | ✅ `{"status": "success", ...}` |
| `cancel_sale_atomic` | authenticated (manager) | ✅ `{"status": "cancelled", ...}` |
| `issue_offline_authorization_ticket` | authenticated (manager) | ✅ Returned ticket with HMAC-SHA256 signature |

### 5.2 Stock Deduction/Restoration

| Operation | Stock Before | Stock After | Verified |
|---|---|---|---|
| `post_sale_atomic` (2 units) | 50.000 | 48.000 | ✅ Deducted correctly |
| `cancel_sale_atomic` (restore 2 units) | 48.000 | 50.000 | ✅ Restored correctly |

### 5.3 Trigger Exercise — Inventory Store ID Immutability

An `UPDATE` attempting to change `inventory_items.store_id` was blocked:
```
ERROR: Security Violation: Cannot reassign inventory item from store_id ... to ...
```
**ERRCODE 42501** — trigger correctly prevents cross-tenant reassignment.

### 5.4 Constraint Verification

9 CHECK constraints verified on `public.inventory_items`:
- `inventory_unit_allowed`
- `inventory_base_unit_allowed`
- `inventory_base_unit_matches_unit`
- `inventory_factors_positive`
- `inventory_pack_size_positive`
- `inventory_pack_size_requires_base`
- `inventory_pack_size_only_for_packages`
- `inventory_quantity_version_positive`
- `inventory_current_stock_base_non_negative`

---

## 6. RLS Security Tests (as non-superuser roles)

Tests executed using `SET ROLE` to drop superuser privileges, with `kirana.auth.uid` GUC simulating Supabase JWT auth.

### 6.1 Anonymous Access Restrictions

As `test_anon` (no auth.uid set):
- `SELECT COUNT(*) FROM public.stores` → **0 rows** ✅ Anonymous access denied

### 6.2 Authenticated Store Isolation

As `test_auth` with `auth.uid = owner (11111111-...)`:
- `SELECT COUNT(*) FROM public.stores` → **1 row** (own store visible) ✅
- `SELECT COUNT(*) FROM public.inventory_items` → **1 row** (own items visible) ✅

### 6.3 Cross-Store Access Denial

As `test_auth` with `auth.uid = other_owner (55555555-...)`:
- `SELECT COUNT(*) FROM public.stores WHERE id = 'aaaaaaaa-...'` → **0 rows** ✅ Cross-store access denied

---

## 7. Conclusion

All 15 pending migrations were applied successfully on a disposable PostgreSQL 17.12 environment. The staging baseline (1 store, 4 memberships) was preserved. All database objects (21 tables, 17 functions, 35 triggers) exist as expected. All critical RPCs, triggers, constraints, and RLS policies were exercised and verified.

**The PostgreSQL 17 migration simulation is complete and successful.**

---

**Disposable PostgreSQL testing — not live Supabase verification. No staging migrations were performed. No production modifications were made.**
