# Smart Self — Staging Rollback, Transaction & Data Preservation Plan (Blockers D & E)

**Target Project:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Date:** 2026-11-25  
**Status:** Pre-deployment baseline recorded; no migrations executed.

---

## 1. Migration Transaction & Tooling Behavior (Blocker D)

### 1.1 `supabase_mcp` `apply_migration` Semantics
- **Atomicity:** Each `apply_migration(project_id, name, query)` call executes the SQL DDL inside a single PostgreSQL execution and records the migration in `supabase_migrations.schema_migrations` only upon success.
- **Explicit `BEGIN;` / `COMMIT;`:** 14 of the 15 pending migrations (`20261116`, `20261117`, `20261119_procurement_grn_unit_aware`, `20261119_unit_aware_foundation`, `20261120_*` through `20261128`) contain explicit `BEGIN;` and `COMMIT;` statements; `20261119_fractional_stock.sql` is a single `DO $$ ... END $$;` block. If executed via `apply_migration` inside an outer transaction wrapper, nested `BEGIN;`/`COMMIT;` can emit a warning or fail with `COMMIT` inside a transaction block depending on the runner. **Mitigation:** Test migration #1 (`20261116`) first, or strip outer `BEGIN;`/`COMMIT;` if using a runner that wraps each file in its own transaction; when using `psql -v ON_ERROR_STOP=1 -1`, keep `BEGIN;`/`COMMIT;` as-is.
- **Interactive Confirmation:** `apply_migration` requires interactive user confirmation per call (auto-cancelled in non-interactive sessions).
- **History Recording:** Do **not** manually insert rows into `supabase_migrations.schema_migrations` to bypass failed migrations.

### 1.2 Failure Detection & Partial Deployment Recovery
1. **Stop Immediately:** If migration $k$ fails, halt execution at $k$. Because each migration is transactional, migration $k$ rolls back cleanly; migrations $1 \dots k-1$ remain committed.
2. **Detect Partial State:** Query `supabase_migrations.schema_migrations` (`list_migrations`) and inspect `information_schema.tables` / `pg_proc` to confirm exact applied state.
3. **Recover:** Diagnose and fix the root cause (never mark a failed migration as applied), then resume from migration $k$. If an unrecoverable schema mismatch occurs on staging, restore from Supabase backup or reset staging schema cleanly (staging only — never production).

---

## 2. Pre-Deployment Staging Baseline Snapshot (Blocker E)

Captured read-only from `upnyfzqdrbshmewceuyj` on 2026-11-25:

### 2.1 Row Counts
| Table | Baseline Row Count |
|---|---|
| `public.stores` | `1` |
| `public.store_members` | `4` |
| `public.inventory_items` | `0` |
| All 10 purchases tables (`suppliers`..`stock_movements`) | `0` each |

### 2.2 Existing Store & Membership Records (Must Remain Intact)
- **Store:**
  - `id`: `6729306e-d920-4dc9-9391-09989bf03c56`
  - `owner_id`: `bd6a97ad-b1d4-4ca3-b030-091cc06faef0`
  - `name`: `Smart Self Security Test Store`
  - `currency`: `₹`
- **Store Members (4 rows for store `6729306e-d920-4dc9-9391-09989bf03c56`):**
  - `c2878ebe-17ec-4c9b-99e9-e9330de409ae` — `user_id`: `bd6a97ad-b1d4-4ca3-b030-091cc06faef0` (`owner`)
  - `930148a5-c9e5-4a0d-8304-013beb842d22` — `user_id`: `296b04fd-8197-43d2-a045-c9a5dbbf2072` (`manager`)
  - `cd04b5f9-e251-4f07-bc71-9c17ca880f8e` — `user_id`: `f22e8ff6-0ff0-4435-92e3-d036c4a912a0` (`cashier`)
  - `29e6ed3d-d441-436e-96f2-e0cea9fb3f81` — `user_id`: `f9e5b6d8-0e7b-4bd6-8110-2165ec36ad2a` (`staff`)

### 2.3 Baseline Constraints & Indexes
- **`stores`:** PK `stores_pkey`, FK `stores_owner_id_fkey`, index `idx_stores_owner_id`.
- **`store_members`:** PK `store_members_pkey`, UNIQUE `store_members_store_id_user_id_key`, CHECK `store_members_role_check`, FKs `store_members_store_id_fkey` & `store_members_user_id_fkey`, indexes `idx_store_members_store_id`, `idx_store_members_user_id`, `idx_store_members_user_store`.
- **`inventory_items`:** PK `inventory_items_pkey`, FK `inventory_items_store_id_fkey`, indexes `idx_inventory_category`, `idx_inventory_current_stock`, `idx_inventory_expiry_date`, `idx_inventory_store_id`.

---

## 3. Post-Deployment Data Preservation Verification Queries

Run immediately after Phase 5 deployment completes:

```sql
-- 1. Verify exact store record preserved
SELECT id, owner_id, name, currency
FROM public.stores
WHERE id = '6729306e-d920-4dc9-9391-09989bf03c56';

-- 2. Verify all 4 store_members preserved with intact roles and active status
SELECT id, store_id, user_id, role, status
FROM public.store_members
WHERE store_id = '6729306e-d920-4dc9-9391-09989bf03c56'
ORDER BY created_at;

-- 3. Verify inventory_items widened to NUMERIC(18,3) with 0 lost rows
SELECT data_type, numeric_precision, numeric_scale
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'inventory_items' AND column_name = 'current_stock';
```
