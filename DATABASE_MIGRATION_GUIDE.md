# KiranaAssist — Database Migration Guide

**Scope:** `supabase/schema.sql` and `supabase/migrations/*.sql` (19 migrations, up through `20261201_phase_4_5_security_remediation.sql`).

---

## 1. Execution Order

### Fresh Installation
1. Apply `supabase/schema.sql` (wrapped in `BEGIN; ... COMMIT;`).
2. Apply all files in `supabase/migrations/` in **lexicographical (`LC_ALL=C` / ASCII) order**:

| # | Migration File | Notes / Key Scope |
|---|---|---|
| 1 | `20261109_production_hardened_rls.sql` | Initial hardened RLS policies |
| 2 | `20261111_secure_rls_remediation.sql` | `private` schema helpers, RLS remediation, no `TRUNCATE` grants |
| 3 | `20261115_purchases_module.sql` | `suppliers`, `purchase_orders`, `purchase_order_items`, `goods_received_notes`, `grn_items`, `purchase_returns`, `purchase_return_items`, `stock_movements` |
| 4 | `20261116_member_management.sql` | `store_invites`, member management RPCs |
| 5 | `20261117_member_security_remediation.sql` | Invite token hashing; **drops `store_invites.token`** |
| 6 | `20261119_fractional_stock.sql` | Widens `inventory_items.current_stock` to `NUMERIC(12, 2)` (single `DO $$` block; no outer `BEGIN/COMMIT`) |
| 7 | `20261119_procurement_grn_unit_aware.sql` | Initial `post_grn_receipt_atomic` & `post_purchase_return_atomic` |
| 8 | `20261119_unit_aware_foundation.sql` | Unit-aware columns (`current_stock_base`, `base_unit`, `quantity_version`, etc.), widens `current_stock` to `NUMERIC(18, 3)` |
| 9 | `20261120_pos_smart_billing_unit_aware.sql` | Unit-aware POS billing & `post_sale_atomic` |
| 10 | `20261120_tiered_pricing_engine.sql` | `product_price_tiers`, `store_pricing_policies` |
| 11 | `20261122_phase4_1_architecture_hardening.sql` | Architecture & constraint hardening |
| 12 | `20261122_phase4_2_pricing_offline_hardening.sql` | Pricing & offline ticket hardening |
| 13 | `20261123_phase4_3_final_security_hardening.sql` | Server-only `stock_movements` DML revocation, RPC hardening |
| 14 | `20261124_phase_4_4_security_hardening.sql` | `sales` / `stock_movements` constraints & RPC hardening |
| 15 | `20261125_phase_4_4_1_security_corrections.sql` | Security corrections |
| 16 | `20261126_phase_4_4_1_security_closure.sql` | Security closure |
| 17 | `20261127_phase_4_4_1_2_security_corrections.sql` | Additional security corrections |
| 18 | `20261128_phase_4_4_1_3_security_remediation.sql` | Multi-session concurrency & `REPEATABLE READ` `40001` remediation |
| 19 | `20261201_phase_4_5_security_remediation.sql` | Phase 4.5 (`SEC-01`, `SEC-03`, `SEC-07`, `SEC-09`, `VER-05`/`VER-06`/`VER-07`) |

### Incremental Upgrade (Already at Phase 4.4.1.3)
Apply only:
- `supabase/migrations/20261201_phase_4_5_security_remediation.sql`

---

## 2. Duplicate Date Prefixes (`20261119`, `20261120`, `20261122`)

Three date prefixes contain multiple files:
1. **`20261119_*` (3 files):**
   - Alphabetical order: `20261119_fractional_stock.sql` → `20261119_procurement_grn_unit_aware.sql` → `20261119_unit_aware_foundation.sql`.
   - `20261119_procurement_grn_unit_aware.sql` defines PL/pgSQL functions referencing columns (`current_stock_base`, `quantity_version`) added by `20261119_unit_aware_foundation.sql`. Because PostgreSQL defers column resolution inside PL/pgSQL function bodies until execution time, lexicographical application succeeds cleanly, **provided both files are applied before serving application traffic**.
2. **`20261120_*` (2 files):**
   - Alphabetical order: `20261120_pos_smart_billing_unit_aware.sql` → `20261120_tiered_pricing_engine.sql`. Safe in this order.
3. **`20261122_*` (2 files):**
   - Alphabetical order: `20261122_phase4_1_architecture_hardening.sql` → `20261122_phase4_2_pricing_offline_hardening.sql`. Matches logical dependency order (`4_1` before `4_2`).

> [!NOTE]
> If using a migration runner that keys strictly on an 8-digit `YYYYMMDD` prefix rather than the full filename, apply migrations via `psql` in lexicographical filename order or ensure the migration history table tracks the full filename.

---

## 3. Idempotency & Locking / Data-Loss Audit

- **Idempotency:** All 19 migrations use `IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP ... IF EXISTS` + `CREATE ...`, or guarded `DO $$` blocks, and 18 of 19 are wrapped in explicit `BEGIN; ... COMMIT;` transactions (`20261119_fractional_stock.sql` is a single atomic `DO $$` block).
- **Locking risks in `20261201_phase_4_5_security_remediation.sql`:**
  - `ALTER TABLE public.goods_received_notes ADD COLUMN IF NOT EXISTS idempotency_key UUID;` and `ALTER TABLE public.purchase_returns ADD COLUMN IF NOT EXISTS idempotency_key UUID;` acquire brief `ACCESS EXCLUSIVE` metadata locks (instant in PostgreSQL 11+ for nullable columns without defaults).
  - `CREATE UNIQUE INDEX IF NOT EXISTS idx_grn_idempotency_key` and `idx_purchase_returns_idempotency_key` run inside `BEGIN; ... COMMIT;` without `CONCURRENTLY`, acquiring a `SHARE` lock that blocks concurrent `INSERT`/`UPDATE`/`DELETE` on `goods_received_notes` and `purchase_returns` for the duration of index creation. On very large tables, pre-create these two partial unique indexes with `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ...` outside a transaction before running the migration.
- **Data-loss / destructive DDL across history:**
  - `20261117_member_security_remediation.sql` executes `ALTER TABLE public.store_invites DROP COLUMN IF EXISTS token;` (intentional removal of legacy plaintext invite tokens in favor of hashed tokens).
  - `20261122_phase4_1_architecture_hardening.sql` and `20261124_phase_4_4_security_hardening.sql` drop and recreate `CHECK` constraints on `sale_items`, `sales`, and `stock_movements`.
  - `20261201_phase_4_5_security_remediation.sql` contains **no table/column drops and no row deletions**.

---

## 4. Pre-Flight & Apply Commands

```bash
# 1. Take a pre-migration backup
pg_dump "$DATABASE_URL" --format=custom --file="pre_phase4_5_$(date +%Y%m%d_%H%M%S).dump"

# 2. Apply Phase 4.5 migration (incremental)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261201_phase_4_5_security_remediation.sql

# 3. Verify key objects exist
psql "$DATABASE_URL" -c "\d+ public.goods_received_notes" -c "\d+ public.purchase_returns" -c "\df+ public.post_grn_receipt_atomic"
```
