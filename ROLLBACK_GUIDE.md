# KiranaAssist — Database Rollback Guide

**Target:** Safe rollback of `supabase/migrations/20261201_phase_4_5_security_remediation.sql` (Phase 4.5).

---

## 1. Rollback Principles

1. **Prefer Forward-Fix or Snapshot Restore:** If the database has already processed new Phase 4.5 traffic (e.g., GRNs or purchase returns with `idempotency_key` populated), restoring from the pre-migration `pg_dump` snapshot or applying a targeted forward-fix migration is safer than dropping schema objects.
2. **Security Trade-off Warning:** Rolling back `20261201_phase_4_5_security_remediation.sql` re-exposes the `SEC-01`, `SEC-03`, `SEC-07`, and `SEC-09` issues it fixed (e.g., `post_grn_receipt_atomic` / `post_purchase_return_atomic` `SECURITY INVOKER` failure on `stock_movements`, `service_role` inactive-member acceptance in `post_sale_atomic`, missing `p_scope` allowlist on `issue_offline_authorization_ticket`, and mutable `store_id` on pricing tables). Only roll back during an active incident and restrict client traffic if needed.

---

## 2. Option A — Full Snapshot Restore (Pre-Traffic / Severe Incident)

```bash
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" pre_phase4_5_<timestamp>.dump
```

---

## 3. Option B — Targeted Schema & Function Rollback (Zero-Data-Loss)

Run inside a transaction (`psql "$DATABASE_URL" -v ON_ERROR_STOP=1`):

```sql
BEGIN;

-- 1. Remove Phase 4.5 pricing store_id immutability triggers & function (SEC-09)
DROP TRIGGER IF EXISTS trg_guard_price_tiers_store_id_immutable ON public.product_price_tiers;
DROP TRIGGER IF EXISTS trg_guard_store_pricing_policies_store_id_immutable ON public.store_pricing_policies;
DROP FUNCTION IF EXISTS public.guard_pricing_store_id_immutable();

-- 2. Restore prior price_tiers_update_policy (without explicit WITH CHECK)
DROP POLICY IF EXISTS "price_tiers_update_policy" ON public.product_price_tiers;
CREATE POLICY "price_tiers_update_policy" ON public.product_price_tiers
    FOR UPDATE TO authenticated
    USING (private.is_store_member(store_id));

-- 3. Drop Phase 4.5 idempotency indexes (keep idempotency_key columns to preserve audit data,
--    or drop columns only if you are certain no application code references them)
DROP INDEX IF EXISTS public.idx_grn_idempotency_key;
DROP INDEX IF EXISTS public.idx_purchase_returns_idempotency_key;

COMMIT;
```

After the transaction above:
- Re-apply the Phase 4.4.1.3 definitions of `public.issue_offline_authorization_ticket` and `public.post_sale_atomic` from `supabase/migrations/20261128_phase_4_4_1_3_security_remediation.sql`.
- Re-apply the prior definitions of `public.post_grn_receipt_atomic` and `public.post_purchase_return_atomic` from `supabase/migrations/20261119_procurement_grn_unit_aware.sql` (note: those prior definitions are `SECURITY INVOKER` and will reject direct `authenticated` writes to `stock_movements` under Phase 4.3+ privileges).

---

## 4. Post-Rollback Verification

```sql
-- Confirm Phase 4.5 triggers are removed
SELECT tgname, tgrelid::regclass
FROM pg_trigger
WHERE tgname IN (
    'trg_guard_price_tiers_store_id_immutable',
    'trg_guard_store_pricing_policies_store_id_immutable'
);

-- Confirm idempotency indexes are removed
SELECT indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('idx_grn_idempotency_key', 'idx_purchase_returns_idempotency_key');
```
