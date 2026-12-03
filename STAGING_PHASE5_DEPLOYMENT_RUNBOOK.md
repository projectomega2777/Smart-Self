# STAGING_PHASE5_DEPLOYMENT_RUNBOOK.md

**Role:** Release Manager, Supabase Database Engineer  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Status:** DEPLOYMENT RUNBOOK — PRE-DEPLOYMENT PREPARATION ONLY  
**Date:** 2026-12-01  
**Restriction:** No database writes. No migration execution. No staging or production changes.

---

## 1. PURPOSE

This runbook prepares the staging deployment of 15 pending migrations. It identifies safe preparation commands, write commands, and approval checkpoints. **No deployment may proceed without explicit owner authorization.**

---

## 2. PRE-DEPLOYMENT STATE

| Item | Value |
|---|---|
| Source branch | `phase-4.4.1.3-security-fixes` (HEAD `6067782`) |
| Staging project | `upnyfzqdrbshmewceuyj` |
| Staging PostgreSQL | 17.11.0.018 (`ap-south-1`) |
| Pending migrations | 15 files |
| `schema_migrations` rows | 0 (baseline untracked) |
| Baseline on staging | 1 store, 4 memberships, 0 inventory items |

---

## 3. MIGRATION EXECUTION ORDER

All 15 migrations in exact documented order:

| Seq | File | Version Prefix |
|---|---|---|
| 1 | `20261116_member_management.sql` | `20261116` |
| 2 | `20261117_member_security_remediation.sql` | `20261117` |
| 3 | `20261119_fractional_stock.sql` | `20261119` |
| 4 | `20261119_procurement_grn_unit_aware.sql` | `20261119` |
| 5 | `20261119_unit_aware_foundation.sql` | `20261119` |
| 6 | `20261120_pos_smart_billing_unit_aware.sql` | `20261120` |
| 7 | `20261120_tiered_pricing_engine.sql` | `20261120` |
| 8 | `20261122_phase4_1_architecture_hardening.sql` | `20261122` |
| 9 | `20261122_phase4_2_pricing_offline_hardening.sql` | `20261122` |
| 10 | `20261123_phase4_3_final_security_hardening.sql` | `20261123` |
| 11 | `20261124_phase_4_4_security_hardening.sql` | `20261124` |
| 12 | `20261125_phase_4_4_1_security_corrections.sql` | `20261125` |
| 13 | `20261126_phase_4_4_1_security_closure.sql` | `20261126` |
| 14 | `20261127_phase_4_4_1_2_security_corrections.sql` | `20261127` |
| 15 | `20261128_phase_4_4_1_3_security_remediation.sql` | `20261128` |

**Duplicate prefix note:** `20261119`×3, `20261120`×2, `20261122`×2. Supabase CLI `db push` will fail on duplicate version keys. MCP `apply_migration` generates unique timestamps and avoids this.

---

## 4. SAFE PREPARATION COMMANDS (READ-ONLY)

These commands do NOT modify any database:

```bash
# Verify Supabase CLI availability
npx supabase --version

# Inspect migration files (read-only)
ls -la supabase/migrations/

# Check local PostgreSQL 17 status
"C:\Program Files\PostgreSQL\17\bin\pg_isready.exe" -h 127.0.0.1 -p 54322

# Verify migration SQL syntax (read-only, local disposable DB only)
"C:\Program Files\PostgreSQL\17\bin\psql.exe" -h 127.0.0.1 -p 54322 -U postgres -d kirana_test -c "SELECT version();"

# Review audit SQL (read-only)
cat supabase/audit_rls_and_grants.sql
```

---

## 5. WRITE COMMANDS (REQUIRE OWNER APPROVAL)

These commands modify database state and MUST NOT be run without explicit authorization:

```bash
# DO NOT RUN WITHOUT APPROVAL:
npx supabase link --project-ref upnyfzqdrbshmewceuyj      # Links to staging project
npx supabase db push                                       # Executes migrations on staging
npx supabase migration <any write subcommand>             # Any migration write
```

**Approval checkpoints:**
1. Owner approves `supabase link` to `upnyfzqdrbshmewceuyj`
2. Owner approves each `supabase db push` migration batch
3. Owner approves post-deployment verification queries

---

## 6. EXPECTED SCHEMA CHANGES

After all 15 migrations, the following new objects will exist:

**New tables:**
- `public.store_invitations`
- `public.sales`
- `public.sale_items`
- `public.product_price_tiers`
- `public.store_pricing_policies`
- `public.offline_authorization_tickets`
- `private.store_security_settings`
- `private.cancellation_idempotency`

**New columns on existing tables:**
- `public.store_members`: `email`, `display_name`, `status`
- `public.inventory_items`: `current_stock_base`, `base_unit`, `stock_unit_factor`, `purchase_unit`, `purchase_unit_factor`, `sale_unit`, `sale_unit_factor`, `pack_size_base`, `quantity_version`
- `public.purchase_order_items`: `unit`, `unit_factor`, `base_unit`, `quantity_base`, `stock_unit`, `stock_unit_factor`
- `public.grn_items`: same snapshot columns
- `public.purchase_return_items`: same snapshot columns
- `public.stock_movements`: `unit`, `unit_factor`, `base_unit`, `quantity_base`, `stock_unit`, `stock_unit_factor`, `balance_after`
- `public.sales`: `status`, `cancelled_at`, `cancelled_by`, `cancel_reason`

**New RPCs:**
- `public.invite_store_member_by_email`
- `public.revoke_store_invitation`
- `public.my_store_invitations`
- `public.accept_store_invitation`
- `public.post_grn_receipt_atomic`
- `public.post_purchase_return_atomic`
- `public.post_sale_atomic`
- `public.cancel_sale_atomic`
- `public.issue_offline_authorization_ticket`

---

## 7. EXPECTED PRIVILEGE CHANGES

| Object | anon | authenticated | service_role |
|---|---|---|---|
| `public.stores` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `public.store_members` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `public.store_invitations` | REVOKED ALL | SELECT | ALL |
| `public.inventory_items` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `public.sales` | REVOKED ALL | SELECT only | ALL |
| `public.sale_items` | REVOKED ALL | SELECT only | ALL |
| `public.stock_movements` | REVOKED ALL | SELECT only | ALL |
| `public.offline_authorization_tickets` | REVOKED ALL | SELECT only | ALL |
| `public.product_price_tiers` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `public.store_pricing_policies` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `private.store_security_settings` | REVOKED ALL | REVOKED ALL | ALL |
| `private.cancellation_idempotency` | REVOKED ALL | REVOKED ALL | ALL |

**RPC EXECUTE:**
- `cancel_sale_atomic`: authenticated only (service_role REVOKED)
- `issue_offline_authorization_ticket`: authenticated only (service_role REVOKED)
- `post_sale_atomic`, `post_grn_receipt_atomic`, `post_purchase_return_atomic`: authenticated + service_role
- All invitation RPCs: authenticated only

---

## 8. POST-DEPLOYMENT VERIFICATION QUERIES (READ-ONLY)

```sql
-- 1. Migration history recording
SELECT COUNT(*) FROM supabase_migrations.schema_migrations;  -- Expected: 15

-- 2. Baseline data preservation
SELECT COUNT(*) FROM public.stores;                          -- Expected: 1
SELECT COUNT(*) FROM public.store_members;                   -- Expected: 4
SELECT COUNT(*) FROM public.inventory_items;                 -- Expected: 0

-- 3. RLS status
SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public','private') AND c.relkind = 'r'
ORDER BY n.nspname, c.relname;

-- 4. Private schema isolation
SELECT has_schema_privilege('authenticated', 'private', 'USAGE') AS auth_private_usage;  -- Expected: false
SELECT has_schema_privilege('anon', 'private', 'USAGE') AS anon_private_usage;            -- Expected: false
SELECT has_schema_privilege('service_role', 'private', 'USAGE') AS service_private_usage; -- Expected: true

-- 5. Function EXECUTE privileges
SELECT has_function_privilege('anon', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE');  -- Expected: false
SELECT has_function_privilege('authenticated', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE');  -- Expected: true
SELECT has_function_privilege('service_role', 'public.cancel_sale_atomic(UUID, UUID, TEXT, UUID)', 'EXECUTE');  -- Expected: false

-- 6. SECURITY DEFINER search_path
SELECT n.nspname, p.proname, p.proconfig
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public','private') AND p.prosecdef = true;
  -- Expected: all proconfig contain 'search_path='

-- 7. FORCE RLS on sensitive tables
SELECT n.nspname, c.relname, c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public','private') AND c.relkind = 'r'
  AND c.relname IN ('sales','sale_items','stock_movements','offline_authorization_tickets');
  -- Expected: all true
```

---

## 9. DATA PRESERVATION CHECKS

Before and after migration, verify:

| Check | Query | Expected |
|---|---|---|
| Store count | `SELECT COUNT(*) FROM public.stores` | 1 (unchanged) |
| Membership count | `SELECT COUNT(*) FROM public.store_members` | 4 (unchanged) |
| Inventory count | `SELECT COUNT(*) FROM public.inventory_items` | 0 (unchanged) |
| Store owner | `SELECT owner_id FROM public.stores WHERE id = '...'` | Original owner UUID |
| Membership roles | `SELECT role FROM public.store_members` | owner, manager, cashier, staff |

---

## 10. ROLLBACK AND FORWARD-RECOVERY DECISION TREE

```
Migration N fails:
  └─ All migrations 1 through N-1 have committed
  └─ Migration N is rolled back (transaction boundary)
  └─ Migration N+1 is NOT attempted
  ├─ Option A: Fix the issue, re-run migration N
  ├─ Option B: Stop deployment, assess impact
  └─ Option C: Roll back all migrations (requires separate approved procedure)
  
Partial deployment (some migrations applied):
  ├─ schema_migrations records applied versions
  ├─ Remaining migrations can be applied in sequence
  └─ No re-application of already-applied migrations (idempotent SQL)
```

**No automated rollback procedure exists.** Rollback requires separate owner-approved procedure.

---

## 11. STAGING DEPLOYMENT CHECKLIST

- [ ] Owner approval for staging deployment
- [ ] Owner approval for `supabase link` to `upnyfzqdrbshmewceuyj`
- [ ] Migration history strategy confirmed (MCP `apply_migration` recommended)
- [ ] Duplicate prefix handling confirmed (MCP avoids duplicate key errors)
- [ ] Pre-deployment baseline snapshot recorded
- [ ] All 15 migrations verified on disposable PostgreSQL 17
- [ ] Post-deployment verification queries prepared
- [ ] Rollback procedure defined and approved
- [ ] Post-deployment security audit (`audit_rls_and_grants.sql`) scheduled

---

## 12. PRODUCTION ISOLATION CHECKLIST

- [ ] Production database connection string NOT used
- [ ] Production credentials NOT accessed
- [ ] `supabase db push` NOT targeting production
- [ ] Production `schema_migrations` NOT modified
- [ ] Production RLS policies NOT changed
- [ ] Production data NOT modified

---

## 13. FAILURE HANDLING

| Failure Type | Handling |
|---|---|
| Migration SQL error | Transaction rolls back automatically. Fix issue, re-run. |
| Duplicate version key (db push) | Use MCP `apply_migration` instead. |
| Connection failure | Check network, credentials, project status. |
| Partial deployment | Check `schema_migrations`, apply remaining migrations. |
| RLS assertion failure | Investigate, do not weaken RLS. Fix migration or policy. |

---

## 14. OWNER APPROVAL CHECKPOINTS

| Checkpoint | Required Approval |
|---|---|
| Link to staging project | Owner |
| Execute migration 1-15 | Owner |
| Post-deployment verification | Owner |
| Any production access | Separate approval |

---

## 15. LIMITATIONS

- No live staging connection was established during preparation
- MCP `apply_migration` behavior not directly verified (cloud-side service)
- Rollback procedure not tested
- Production deployment not addressed in this runbook
