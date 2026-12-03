# STAGING_MIGRATION_HISTORY_FINAL_STRATEGY.md

**Role:** Principal Database Security Auditor  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Status:** MIGRATION HISTORY STRATEGY — READ-ONLY DOCUMENTATION  
**Restriction:** No staging migration history modified. No entries fabricated.

---

## 1. BASELINE SOURCES — WHY UNTRACKED

Per `STAGING_SCHEMA_DEPLOYMENT_PLAN.md` Section 1.1, live read-only inspection of `upnyfzqdrbshmewceuyj` confirms:

| Baseline Source | Objects Present on Staging | `schema_migrations` Entry |
|---|---|---|
| `supabase/schema.sql` | stores, store_members, inventory_items (1 store, 4 members, 0 items) | **None — 0 rows in table** |
| `20261109_production_hardened_rls.sql` | RLS enabled on base tables | **None** |
| `20261111_secure_rls_remediation.sql` | private schema, RLS helpers, RLS policies | **None** |
| `20261115_purchases_module.sql` | 10 purchases tables + triggers | **None** |

**Why untracked:** The baseline objects were applied manually to the staging project (per plan Section 1.1: "applied manually without entries in `supabase_migrations.schema_migrations`, which currently has `0` rows"). This is an observed fact, not an assumption.

---

## 2. WHAT `supabase db push` WOULD ATTEMPT

`supabase db push` parses the leading digits before `_` as the primary key `version` in `supabase_migrations.schema_migrations`.

### 2.1 Duplicate version prefix problem

Three version prefixes are shared by multiple files:

| Prefix | Files | Count |
|---|---|---|
| `20261119` | `20261119_fractional_stock.sql`, `20261119_procurement_grn_unit_aware.sql`, `20261119_unit_aware_foundation.sql` | 3 |
| `20261120` | `20261120_pos_smart_billing_unit_aware.sql`, `20261120_tiered_pricing_engine.sql` | 2 |
| `20261122` | `20261122_phase4_1_architecture_hardening.sql`, `20261122_phase4_2_pricing_offline_hardening.sql` | 2 |

`supabase db push` would **fail with a duplicate version key error** on the second file sharing any of these prefixes, unless filenames are given unique 14-digit timestamps (e.g., `20261119000001_...`).

### 2.2 Baseline re-application risk

Since `schema_migrations` has 0 rows, `supabase db push` would attempt to apply ALL migrations including the 4 baseline sources. While the migration SQL is largely idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), re-application is unnecessary and potentially error-prone.

---

## 3. ARE UNIQUE 14-DIGIT FILENAMES NEEDED?

| Mechanism | Needs unique 14-digit names? | Reason |
|---|---|---|
| `supabase db push` | **Yes** | Parses `YYYYMMDDHH` prefix as primary key `version`; duplicates cause key error |
| MCP `apply_migration` | **No** | Generates unique `YYYYMMDDHHMMSS` timestamp at execution time; stores filename in `name` column separately |
| Direct `psql` | **No** | Executes files in lexicographical order; no version table written |

**Conclusion:** Unique 14-digit filenames are needed **only** if `supabase db push` is used. They are **not needed** if MCP `apply_migration` is used (the recommended mechanism per plan Section 1.3).

---

## 4. SAFE BASELINE RECONCILIATION STRATEGY

A safe strategy exists **without modifying staging migration history**:

1. **Do not** insert rows into `schema_migrations` for the 4 baseline sources (restriction #4).
2. **Do not** rename migration files unless a separate, reviewed change is explicitly requested (restriction in Task 3).
3. Deploy the 15 pending migrations via MCP `apply_migration`, which generates unique version timestamps and records them in `schema_migrations`.
4. The 4 baseline sources remain "untracked" — their objects exist on staging but are not represented in migration history. This is a known pre-existing gap.

**Risk:** Future `supabase db push` attempts would fail on duplicate prefixes and would attempt to re-apply baseline migrations. This is a known limitation of the current state.

---

## 5. STAGING vs PRODUCTION MIGRATION HISTORY

| Aspect | Staging (`upnyfzqdrbshmewceuyj`) | Production |
|---|---|---|
| `schema_migrations` rows | 0 | Untouched (per restriction #2) |
| Baseline objects present | Yes | Completely untouched |
| Pending migrations | 15 (not yet applied) | 15 (not yet applied) |
| Deployment mechanism | MCP `apply_migration` (recommended) | Not yet determined |
| History recording | Via MCP unique timestamps | Not applicable (no migration executed) |

Staging and production will **not** share the same migration history until migrations are actually deployed to each. Staging's `schema_migrations` will record the 15 pending migration versions (via MCP unique timestamps); production's will remain at its current state until explicitly deployed.

---

## 6. CONCLUSION

- Four baseline sources are untracked because they were applied manually without `schema_migrations` entries.
- `supabase db push` would fail on duplicate version prefixes and attempt baseline re-application.
- Unique 14-digit filenames are needed only for `supabase db push`, not for MCP `apply_migration`.
- No history entries were inserted or fabricated.
- Migration files were not renamed.
