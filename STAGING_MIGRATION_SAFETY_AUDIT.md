# Smart Self — Staging Migration Safety Audit (Blocker B)

**Scope:** All 15 pending migrations (`20261116_member_management.sql` through `20261128_phase_4_4_1_3_security_remediation.sql`)  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Date:** 2026-11-25  
**Status:** Read-only static audit complete; no migrations executed.

---

## 1. Summary of Potentially Destructive / Mutating DDL Across 15 Pending Migrations

Zero `DROP TABLE`, `TRUNCATE`, or `DELETE FROM` statements exist in any of the 15 pending migrations. Every mutating DDL operation is documented below.

| Migration | `DROP COLUMN` | `DROP FUNCTION` | `DROP CONSTRAINT` | `DROP POLICY` | `DROP TRIGGER` | `ALTER TYPE` | `CREATE OR REPLACE` | `REVOKE` / `GRANT` | `SECURITY DEFINER` |
|---|---|---|---|---|---|---|---|---|---|
| `20261116_member_management.sql` | 0 | 0 | 1 | 4 | 2 | 0 | 7 | 6 / 7 | 5 |
| `20261117_member_security_remediation.sql` | **1 (`token`)** | 8 | 5 | 1 | 4 | 0 | 12 | 13 / 11 | 12 |
| `20261119_fractional_stock.sql` | 0 | 0 | 0 | 0 | 0 | **1** | 0 | 0 / 0 | 0 |
| `20261119_procurement_grn_unit_aware.sql` | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 / 2 | 0 |
| `20261119_unit_aware_foundation.sql` | 0 | 0 | 0 | 0 | 14 | **1** | 3 | 0 / 0 | 0 |
| `20261120_pos_smart_billing_unit_aware.sql` | 0 | 0 | 0 | 6 | 2 | 0 | 3 | 0 / 1 | 0 |
| `20261120_tiered_pricing_engine.sql` | 0 | 0 | 0 | 6 | 0 | 0 | 3 | 0 / 0 | 0 |
| `20261122_phase4_1_architecture_hardening.sql` | 0 | 1 | 1 | 2 | 2 | 0 | 2 | 2 / 2 | 0 |
| `20261122_phase4_2_pricing_offline_hardening.sql` | 0 | 2 | 1 | 1 | 0 | 0 | 2 | 4 / 2 | 0 |
| `20261123_phase4_3_final_security_hardening.sql` | 0 | 3 | 0 | 2 | 2 | 0 | 6 | 6 / 4 | 4 |
| `20261124_phase_4_4_security_hardening.sql` | 0 | 0 | 3 | 0 | 1 | 0 | 8 | 16 / 11 | 5 |
| `20261125_phase_4_4_1_security_corrections.sql` | 0 | 0 | 0 | 6 | 1 | 0 | 4 | 11 / 10 | 3 |
| `20261126_phase_4_4_1_security_closure.sql` | 0 | 0 | 0 | 8 | 0 | 0 | 3 | 4 / 3 | 3 |
| `20261127_phase_4_4_1_2_security_corrections.sql` | 0 | 0 | 0 | 1 | 0 | 0 | 2 | 11 / 11 | 2 |
| `20261128_phase_4_4_1_3_security_remediation.sql` | 0 | 0 | 0 | 1 | 0 | 0 | 4 | 17 / 15 | 3 |

---

## 2. Detailed Impact Analysis by Operation Category

### 2.1 `DROP COLUMN` — `store_invitations.token` (`20261117_member_security_remediation.sql:153`)
- **Existing object affected:** `public.store_invitations.token` (created one migration earlier in `20261116_member_management.sql`).
- **Dependencies:** `store_invitations` does **not** exist on staging yet (`0` rows). No views, indexes, or application code (`src/lib/member-service.ts`) read `store_invitations.token` — acceptance uses `p_invitation_id` + verified `auth.users.email`.
- **Data loss:** **None** on staging (`store_invitations` is newly created in `20261116` with 0 rows).
- **Application behavior change:** Intentional security fix (F-05): removes unused bearer token secret; `accept_store_invitation(UUID)` requires an explicit invitation UUID.
- **Rollback:** `ALTER TABLE public.store_invitations ADD COLUMN token UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE;` (values cannot be recovered if rows existed, though 0 rows exist on staging).

### 2.2 `ALTER COLUMN ... TYPE` — `inventory_items.current_stock` (`20261119_fractional_stock.sql:33`, `20261119_unit_aware_foundation.sql:54`)
- **Existing object affected:** `public.inventory_items.current_stock` (currently `integer` on staging, `0` rows).
- **Dependencies:** `idx_inventory_current_stock` (automatically rebuilt by PostgreSQL `ALTER COLUMN ... TYPE`). No views depend on `current_stock`.
- **Data loss:** **None.** `integer` → `NUMERIC(12,2)` → `NUMERIC(18,3)` is strictly widening and lossless. Staging currently has `0` rows in `inventory_items`.
- **Application behavior change:** Preserves fractional stock quantities (e.g., `1.5 kg`, `0.25 L`) instead of truncating to integer.
- **Rollback:** Reversible via `ALTER COLUMN current_stock TYPE INTEGER USING current_stock::integer;` only if no fractional values exist.

### 2.3 `DROP FUNCTION` (`20261117`, `20261122_phase4_1`, `20261122_phase4_2`, `20261123`)
- **`20261117` (8 drops):** Drops `guard_store_membership_*`, `guard_store_owner_id`, and the 4 invitation RPCs (`invite_store_member_by_email`, `revoke_store_invitation`, `my_store_invitations`, `accept_store_invitation`) immediately after dropping their dependent triggers, then recreates hardened `SECURITY DEFINER` (`SET search_path = ''`) versions in the same transaction. Note: none of these exist on staging yet.
- **`20261122_phase4_1`, `20261122_phase4_2`, `20261123`:** Drops older overloaded signatures of `public.post_sale_atomic(...)` before creating the updated signature with `p_override_reason` / `p_offline_ticket` parameters, preventing signature ambiguity in PostgREST.
- **Data loss:** **None** (routine definitions only).
- **Application behavior change:** Matches current `src/lib/sales-service.ts` and `src/lib/member-service.ts` RPC calls.
- **Rollback:** Restorable by re-applying the prior function definition inside a transaction.

### 2.4 `DROP POLICY` & `DROP CONSTRAINT` & `DROP TRIGGER`
- **Affected objects:** `store_members_delete_policy` (tightened in `20261116` & `20261117` so employees cannot self-delete; only `private.is_store_owner(store_id)` may delete), `store_members` / `store_invitations` / `sales` / `sale_items` / `product_price_tiers` / `store_pricing_policies` policies and check constraints, and `trg_guard_store_membership_*` / parent-store consistency triggers.
- **Dependencies:** All dropped policies/triggers/constraints are immediately recreated in the same `BEGIN ... COMMIT` transaction.
- **Data loss:** **None.**
- **Rollback:** Re-instate prior policy/constraint SQL (note: self-delete `store_members` policy must **never** be restored per F-01/F-08).

### 2.5 `REVOKE` / `GRANT` and `SECURITY DEFINER` Changes (Especially `20261128`)
- **`private` schema:** `REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated; GRANT USAGE ON SCHEMA private TO service_role;`
- **`private.store_security_settings`:** `ENABLE` + `FORCE ROW LEVEL SECURITY`; all privileges revoked from `PUBLIC, anon, authenticated`.
- **Public tables (17 tables):** `REVOKE ALL ... FROM PUBLIC, anon;` — `authenticated` retains RLS-gated DML; `anon` has zero table access.
- **RPC `EXECUTE` permissions:**
  - `cancel_sale_atomic` & `issue_offline_authorization_ticket`: `authenticated` **only** (`PUBLIC`, `anon`, `service_role` revoked).
  - `post_sale_atomic`: `authenticated` and `service_role` (with strict actor validation; NULL-JWT fallback removed).
  - `post_grn_receipt_atomic` & `post_purchase_return_atomic`: `authenticated` and `service_role` (`PUBLIC`, `anon` revoked).
- **`SECURITY DEFINER` `search_path`:** All `SECURITY DEFINER` functions in `public` and `private` explicitly pin `SET search_path = ''`.
- **Application behavior change:** Authenticated client workflows continue via `authenticated` JWT; unauthenticated `anon` table/RPC probes fail closed with `42501`.
