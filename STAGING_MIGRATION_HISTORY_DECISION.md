# STAGING_MIGRATION_HISTORY_DECISION.md

**Role:** Principal Database Security Auditor, Supabase Migration Engineer  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Status:** MIGRATION HISTORY DECISION — FINAL  
**Date:** 2026-12-01  
**Restriction:** Read-only. No migrations executed. No staging or production changes.

---

## 1. EXECUTIVE SUMMARY

**Recommended deployment mechanism: Supabase MCP `apply_migration`** (one call per migration, interactive confirmation per call).

Rationale: MCP `apply_migration` generates unique `YYYYMMDDHHMMSS` version timestamps at execution time, avoiding the duplicate version prefix collision that would break `supabase db push`. The four baseline sources are untracked (0 rows in `schema_migrations`) and should remain so — no history entries should be fabricated.

---

## 2. BASELINE SOURCE CLASSIFICATION

| Baseline Source | Classification | Status on Staging | `schema_migrations` Entry |
|---|---|---|---|
| `supabase/schema.sql` | Initial database schema | Present (1 store, 4 members, 0 items) | None |
| `20261109_production_hardened_rls.sql` | Initial security migration | Present (RLS on base tables) | None |
| `20261111_secure_rls_remediation.sql` | Initial security migration | Present (private schema + RLS helpers) | None |
| `20261115_purchases_module.sql` | Initial feature migration | Present (10 purchases tables) | None |

**Classification:** All four are **initial setup migrations** applied manually to the staging project without `schema_migrations` entries. They are not reference material or non-migration scripts — they are real schema changes that exist as database objects.

**Why untracked:** Per `STAGING_SCHEMA_DEPLOYMENT_PLAN.md` Section 1.1, they were "applied manually without entries in `supabase_migrations.schema_migrations`, which currently has `0` rows." This is an observed fact from live read-only inspection.

**Do not** insert history entries for these — restriction #4 prohibits modifying `schema_migrations`.

---

## 3. DUPLICATE VERSION PREFIX ANALYSIS

Three date prefixes are shared by multiple pending migration files:

| Prefix | Files | Count | CLI Impact |
|---|---|---|---|
| `20261119` | `20261119_fractional_stock.sql`, `20261119_procurement_grn_unit_aware.sql`, `20261119_unit_aware_foundation.sql` | 3 | ❌ Duplicate version key error |
| `20261120` | `20261120_pos_smart_billing_unit_aware.sql`, `20261120_tiered_pricing_engine.sql` | 2 | ❌ Duplicate version key error |
| `20261122` | `20261122_phase4_1_architecture_hardening.sql`, `20261122_phase4_2_pricing_offline_hardening.sql` | 2 | ❌ Duplicate version key error |

**CLI behavior:** `supabase db push` parses the leading digits before `_` as the primary key `version` in `supabase_migrations.schema_migrations`. Duplicate prefixes will fail with a duplicate version key error on the second file sharing each prefix.

**MCP behavior:** `apply_migration` generates a unique `YYYYMMDDHHMMSS` version timestamp at execution time and stores the filename in the `name` column separately. Duplicate filename prefixes do not collide.

**Ordering note:** Within `20261119`, `procurement_grn_unit_aware` sorts before `unit_aware_foundation` alphabetically. Both succeed at DDL time regardless of order because PL/pgSQL defers column validation in `CREATE OR REPLACE FUNCTION` until runtime. MCP `apply_migration` executes in the order called by the operator.

---

## 4. SUPABASE CLI DEPLOYMENT EVALUATION

| Criterion | Assessment |
|---|---|
| Migration ordering | Lexicographical filename order |
| Version uniqueness | ❌ Fails — duplicate prefixes cause key errors |
| History recording | ✅ Writes to `schema_migrations` |
| Transaction behavior | ✅ Each migration in its own transaction |
| Failure recovery | ✅ Failed migration rolls back |
| Retry behavior | ✅ Idempotent SQL (`IF NOT EXISTS`, `CREATE OR REPLACE`) |
| Partial execution risk | ✅ Per-migration transaction boundaries |
| Future staging compatibility | ❌ Would fail without renaming files |
| Future production compatibility | ❌ Same duplicate prefix issue |
| Required permissions | Database connection + migration execution |
| Operational limitations | Cannot handle duplicate version prefixes |

**Verdict: NOT recommended** for this deployment due to duplicate version prefixes.

---

## 5. SUPABASE MCP `apply_migration` EVALUATION

| Criterion | Assessment | Evidence Class |
|---|---|---|
| Migration ordering | Operator-controlled (one call at a time) | Documentation (C) |
| Version uniqueness | ✅ Generates unique `YYYYMMDDHHMMSS` timestamp | Documentation (C) |
| History recording | ✅ Writes version + name to `schema_migrations` | Documentation (C) |
| Transaction behavior | Unknown — cloud-side execution layer | Unknown (D) |
| Failure recovery | Unknown — depends on MCP implementation | Unknown (D) |
| Retry behavior | Unknown — no evidence available | Unknown (D) |
| Partial execution risk | Unknown — depends on MCP implementation | Unknown (D) |
| Future staging compatibility | ✅ No duplicate prefix issue | Documentation (C) |
| Future production compatibility | ✅ Same mechanism works | Documentation (C) |
| Required permissions | Supabase API access + project linking | Documentation (C) |
| Operational limitations | Interactive confirmation per call; cannot inspect MCP implementation | Documentation (C) |

**Verdict: RECOMMENDED** — avoids duplicate prefix issues. However, actual MCP behavior (transaction boundaries, history insertion, failure recovery) cannot be verified without executing a live migration, which is prohibited.

---

## 6. HISTORY INTEGRITY STRATEGY

1. **Do not** insert rows into `schema_migrations` for the 4 baseline sources (restriction #4).
2. **Do not** rename migration files unless a separate, reviewed change is explicitly requested.
3. **Do not** fabricate migration history entries.
4. Deploy the 15 pending migrations via MCP `apply_migration`, one at a time, in documented order.
5. Each migration generates a unique version timestamp and records itself in `schema_migrations`.
6. The 4 baseline sources remain "untracked" — their objects exist on staging but are not represented in migration history. This is a known pre-existing gap.

**Risk:** Future `supabase db push` operations would fail on duplicate prefixes and attempt to re-apply baseline migrations. This is an accepted operational limitation.

---

## 7. FUTURE STAGING STRATEGY

- Deploy 15 pending migrations via MCP `apply_migration` in exact documented order.
- After deployment, verify `schema_migrations` contains 15 entries with unique version timestamps.
- Run `supabase/audit_rls_and_grants.sql` (Parts A, B, C) for post-deployment security validation.
- Run data-preservation queries to confirm 1 store, 4 memberships preserved.
- Do not attempt `supabase db push` on staging due to duplicate prefix issue.

---

## 8. FUTURE PRODUCTION STRATEGY

- Production is completely untouched and will remain so until a separate, approved deployment task.
- When production deployment is approved, use the same MCP `apply_migration` mechanism.
- Production will have its own `schema_migrations` table starting from its current state.
- The 15 migrations will be applied to production in the same order with unique version timestamps.
- Staging and production will have independent migration histories — they do not need to match.

---

## 9. FAILURE RECOVERY

| Failure Type | Recovery |
|---|---|
| Migration SQL error | Transaction rolls back automatically. Fix issue, re-run migration. |
| Partial deployment | Check `schema_migrations` for applied versions. Apply remaining migrations in order. |
| Duplicate version key (if `db push` used) | Switch to MCP `apply_migration`. |
| MCP failure mid-execution | Unknown recovery behavior — cloud-side limitation. Document as unresolved. |

No automated rollback procedure exists. Rollback requires separate owner-approved procedure.

---

## 10. REMAINING OWNER DECISIONS

1. **Confirm MCP `apply_migration` as the deployment mechanism** (vs. renaming files for `supabase db push`).
2. **Accept the untracked baseline** (4 sources without `schema_migrations` entries) as a known pre-existing gap.
3. **Accept MCP behavior limitations** (transaction, failure recovery, retry behavior not directly verifiable).
4. **Approve staging deployment** only after live security verification and independent review.

---

## 11. EVIDENCE FILES

- `STAGING_C17_PRIVILEGE_ROOT_CAUSE.md` — C-17 privilege analysis
- `STAGING_C17_REGRESSION_TESTS.sql` — C-17 regression tests
- `STAGING_LIVE_SECURITY_BASELINE.md` — Live staging verification package (prepared, not executed)
- `STAGING_PHASE5_DEPLOYMENT_RUNBOOK.md` — Deployment runbook
- `STAGING_PHASE5_FINAL_READINESS.md` — Final readiness assessment
