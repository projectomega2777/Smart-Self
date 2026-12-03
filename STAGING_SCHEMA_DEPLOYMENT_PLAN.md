# Smart Self — Staging Schema Deployment Plan (Corrected)

**Target Project:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Project URL:** `https://upnyfzqdrbshmewceuyj.supabase.co`  
**PostgreSQL Version:** 17.11.0.018 (`ap-south-1`)  
**Source Branch:** `phase-4.4.1.3-security-fixes` (HEAD `6067782`)  
**Date:** 2026-11-25  
**Status:** ⏸️ **AWAITING INDEPENDENT REVIEW & APPROVAL — NO MIGRATIONS EXECUTED**

> [!IMPORTANT]
> Production is completely untouched. This plan targets **exclusively** the staging project `upnyfzqdrbshmewceuyj`. No migrations will be executed until all blockers are reviewed and explicit approval is granted.

---

## 1. Migration Inventory Reconciliation (Blocker A)

The repository contains **18 migration files** in `supabase/migrations/` plus `supabase/schema.sql`:

### 1.1 Previously Deployed Baseline on Staging (1 `schema.sql` + 3 Migrations)

Live read-only inspection of `upnyfzqdrbshmewceuyj` confirms the following baseline objects already exist (applied manually without entries in `supabase_migrations.schema_migrations`, which currently has `0` rows):

| Baseline Source | Status on Staging | Evidence on `upnyfzqdrbshmewceuyj` |
|---|---|---|
| `supabase/schema.sql` | ✅ Present | `stores` (1 row), `store_members` (4 rows), `inventory_items` (0 rows) |
| `20261109_production_hardened_rls.sql` | ✅ Present | RLS enabled on base tables |
| `20261111_secure_rls_remediation.sql` | ✅ Present | `private` schema + `is_store_member`, `is_store_owner`, `has_store_role`, `prevent_inventory_store_id_change` |
| `20261115_purchases_module.sql` | ✅ Present | 10 purchases tables (`suppliers`..`stock_movements`) + `prevent_purchases_store_id_change` |

### 1.2 Pending Migrations to Deploy (15 Migrations)

| Seq | Migration File | Version Prefix | Purpose |
|---|---|---|---|
| 1 | `20261116_member_management.sql` | `20261116` | Roster metadata on `store_members`, `store_invitations`, member RPCs, owner-lock triggers |
| 2 | `20261117_member_security_remediation.sql` | `20261117` | Member security hardening, removes `store_invitations.token`, `search_path` pinning |
| 3 | `20261119_fractional_stock.sql` | `20261119` ⚠️ | Widens `inventory_items.current_stock` from `integer` to `NUMERIC(12,2)` (idempotent) |
| 4 | `20261119_procurement_grn_unit_aware.sql` | `20261119` ⚠️ | `post_grn_receipt_atomic` & `post_purchase_return_atomic` RPCs |
| 5 | `20261119_unit_aware_foundation.sql` | `20261119` ⚠️ | Widens `current_stock` to `NUMERIC(18,3)`, adds unit metadata & snapshot columns + triggers |
| 6 | `20261120_pos_smart_billing_unit_aware.sql` | `20261120` ⚠️ | Creates `sales`, `sale_items`, `post_sale_atomic` RPC, POS RLS & triggers |
| 7 | `20261120_tiered_pricing_engine.sql` | `20261120` ⚠️ | Creates `product_price_tiers`, `store_pricing_policies`, pricing constraints & RLS |
| 8 | `20261122_phase4_1_architecture_hardening.sql` | `20261122` ⚠️ | Phase 4.1 architecture & cross-store constraint hardening |
| 9 | `20261122_phase4_2_pricing_offline_hardening.sql` | `20261122` ⚠️ | Offline authorization tickets, pricing & override integrity |
| 10 | `20261123_phase4_3_final_security_hardening.sql` | `20261123` | Phase 4.3 security hardening, privilege revocations |
| 11 | `20261124_phase_4_4_security_hardening.sql` | `20261124` | Phase 4.4 HMAC offline tickets, `cancel_sale_atomic`, security settings |
| 12 | `20261125_phase_4_4_1_security_corrections.sql` | `20261125` | Phase 4.4.1 security corrections |
| 13 | `20261126_phase_4_4_1_security_closure.sql` | `20261126` | Phase 4.4.1 security closure |
| 14 | `20261127_phase_4_4_1_2_security_corrections.sql` | `20261127` | Phase 4.4.1.2 security corrections & INR rounding parity |
| 15 | `20261128_phase_4_4_1_3_security_remediation.sql` | `20261128` | Phase 4.4.1.3 remediation: `private` schema isolation, `cancel_sale_atomic` pre-lock tenant isolation & `40001`, `service_role` ACL alignment |

### 1.3 Unique Migration Version Handling (Critical Finding)

Three date prefixes are shared by multiple files (`20261119` × 3, `20261120` × 2, `20261122` × 2):

- **Supabase CLI (`supabase db push`):** Parses the leading digits before `_` as the primary key `version` in `supabase_migrations.schema_migrations`. Duplicate `20261119`, `20261120`, and `20261122` prefixes **will fail with a duplicate version key error** under `supabase db push` unless filenames are given unique 14-digit timestamps (e.g., `20261119000001_...`, `20261119000002_...`).
- **Supabase MCP (`apply_migration`):** Generates a unique `YYYYMMDDHHMMSS` version timestamp at execution time and stores the `name` parameter separately, so duplicate filename prefixes do **not** collide. However, `apply_migration` requires interactive confirmation per call.
- **Direct `psql` / Dashboard SQL Editor:** Executes each `.sql` file in exact lexicographical order (`1` → `15`) without writing to `supabase_migrations.schema_migrations`.
- **Ordering Note (`20261119`):** `20261119_procurement_grn_unit_aware.sql` sorts alphabetically before `20261119_unit_aware_foundation.sql`. Because PL/pgSQL defers column validation inside `CREATE OR REPLACE FUNCTION` until runtime, both orders succeed at DDL time (verified in PGlite).

---

## 2. Missing Database Objects on Staging

- **Tables:** `store_invitations`, `sales`, `sale_items`, `product_price_tiers`, `store_pricing_policies`, `offline_authorization_tickets`, `private.store_security_settings` (plus any idempotency/audit tables created in 4.4–4.4.1.3).
- **Columns on Existing Tables:** `store_members` (`email`, `display_name`, `status`), `inventory_items` (`current_stock` widened to `NUMERIC(18,3)`, `current_stock_base`, `base_unit`, `stock_unit_factor`, `purchase_unit`, `purchase_unit_factor`, `sale_unit`, `sale_unit_factor`, `pack_size_base`, `quantity_version`), plus unit snapshot columns on `purchase_order_items`, `grn_items`, `purchase_return_items`, `stock_movements`.
- **RPCs & Helpers:** `post_grn_receipt_atomic`, `post_purchase_return_atomic`, `post_sale_atomic`, `cancel_sale_atomic`, `issue_offline_authorization_ticket`, `invite_store_member_by_email`, `revoke_store_invitation`, `my_store_invitations`, `accept_store_invitation`, `private.member_current_email`, `private.compute_ticket_signature`, `private.get_or_create_signing_secret`.

---

## 3. Linked Audit, Compatibility, and Recovery Documents

- **Blocker B (Destructive Operations & DDL Audit):** See [`STAGING_MIGRATION_SAFETY_AUDIT.md`](file:///d:/piyush%20workspace/STAGING_MIGRATION_SAFETY_AUDIT.md)
- **Blocker C (Private Schema & RLS Compatibility):** See [`STAGING_RLS_COMPATIBILITY_TEST_PLAN.md`](file:///d:/piyush%20workspace/STAGING_RLS_COMPATIBILITY_TEST_PLAN.md)
- **Blockers D & E (Transaction Semantics, Baseline Snapshot, Rollback):** See [`STAGING_ROLLBACK_AND_RECOVERY_PLAN.md`](file:///d:/piyush%20workspace/STAGING_ROLLBACK_AND_RECOVERY_PLAN.md)

---

## 4. Required Environment Variables & Post-Deployment Verification

- `NEXT_PUBLIC_SUPABASE_URL` / `STAGING_SUPABASE_URL`: `https://upnyfzqdrbshmewceuyj.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `STAGING_SUPABASE_ANON_KEY`: Configured in `.env.local` (never exposed)
- **Post-Deployment Verification Commands:**
  1. `supabase/audit_rls_and_grants.sql` (Parts A, B, C fail-closed catalog assertions)
  2. `get_advisors` on `upnyfzqdrbshmewceuyj` (zero critical security/RLS errors)
  3. Post-deployment data-preservation queries defined in `STAGING_ROLLBACK_AND_RECOVERY_PLAN.md`
  4. Authenticated & anonymous PostgREST/RPC checks (`GET /rest/v1/sales?limit=1` as anon → `401 42501`)

---

**STOPPED AT PHASE 4.** Phase 5 execution remains blocked pending independent review and explicit approval.
