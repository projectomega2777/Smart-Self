# STAGING_MCP_BEHAVIOR_EVIDENCE.md

**Role:** Principal Database Security Auditor  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Status:** MCP BEHAVIOR EVIDENCE — READ-ONLY DOCUMENTATION  
**Restriction:** No staging migrations executed. No live Supabase MCP called.

---

## 1. CAN THE INSTALLED MCP `apply_migration` BE INSPECTED?

**Finding classification: D — Unknown / unverified.**

The Supabase MCP `apply_migration` is a **cloud-side service function** exposed through the Supabase MCP (Model Context Protocol) server. It is not installed as a local binary, script, or inspectable code artifact in this repository. The repository contains only:

- Migration SQL files in `supabase/migrations/`
- `supabase/schema.sql`
- `supabase/audit_rls_and_grants.sql`
- Application source code (`src/`)

There is no local implementation of `apply_migration` to inspect, decompile, or test. Its behavior can only be observed by invoking it against a live Supabase project.

---

## 2. EVIDENCE CLASSIFICATION FRAMEWORK

| Class | Meaning |
|---|---|
| A | Directly verified against the actual MCP implementation |
| B | Verified through a disposable test |
| C | Documentation-based |
| D | Unknown or unverified |

---

## 3. FINDINGS BY TOPIC

### 3.1 Transaction boundaries

**Classification: C — Documentation-based.**

Per the migration files themselves, each migration (except `20261119_fractional_stock.sql`) is wrapped in `BEGIN; ... COMMIT;`. This is **psql-level transaction structure**, not proof of MCP transaction behavior. Whether `apply_migration` wraps each migration in its own transaction, or whether it adds its own transaction boundary around history insertion + migration execution, is unknown without invoking the MCP.

### 3.2 Migration history insertion

**Classification: C — Documentation-based.**

Supabase CLI documentation states that `supabase db push` and MCP `apply_migration` insert rows into `supabase_migrations.schema_migrations`. This has **not** been verified against the actual MCP implementation.

### 3.3 Version timestamp generation

**Classification: C — Documentation-based.**

Per `STAGING_SCHEMA_DEPLOYMENT_PLAN.md` Section 1.3: MCP `apply_migration` generates a unique `YYYYMMDDHHMMSS` version timestamp at execution time. This is documentation-based, not directly verified.

### 3.4 Duplicate version handling

**Classification: C — Documentation-based.**

Per `STAGING_SCHEMA_DEPLOYMENT_PLAN.md` Section 1.3: duplicate `20261119`, `20261120`, `20261122` prefixes will fail under `supabase db push` but not under MCP `apply_migration` (which generates unique timestamps). Not directly verified against MCP.

### 3.5 Consecutive calls in the same second

**Classification: D — Unknown / unverified.**

No evidence available. If `apply_migration` uses `YYYYMMDDHHMMSS` (second-level precision), two consecutive calls within the same second could collide. Unknown whether sub-second precision or additional uniqueness is used.

### 3.6 Failure rollback

**Classification: C — Documentation-based / B — Disposable test (partial).**

The migration SQL files use `BEGIN; ... COMMIT;` blocks, so a SQL error rolls back the migration's DDL/DML. Whether `apply_migration` also rolls back the `schema_migrations` history row on failure (atomicity of history + schema change) is unknown without invoking the MCP.

### 3.7 Retry behavior

**Classification: D — Unknown / unverified.**

No evidence available about whether `apply_migration` retries on transient failures, how many retries, or backoff strategy.

### 3.8 Partial deployment recovery

**Classification: C — Documentation-based.**

If `apply_migration` fails partway through, previously applied migrations retain their `schema_migrations` entries. Whether `apply_migration` is resumable (skips already-applied versions) is unknown without invoking the MCP.

---

## 4. LIMITATION STATEMENT

**Actual MCP behavior cannot be verified without executing a migration against the live staging Supabase project.** Per the absolute restrictions, no staging migration may be executed. Therefore:

- All claims about `apply_migration` transaction behavior, history insertion, version generation, duplicate handling, retry, and recovery are **documentation-based (Class C)** or **unknown (Class D)**.
- The disposable PostgreSQL 17 tests (reported separately) verified **psql execution of migration SQL**, not MCP behavior. They do not constitute proof of MCP behavior.

No claim of direct MCP verification is made in this report.
