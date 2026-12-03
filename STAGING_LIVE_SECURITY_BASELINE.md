# STAGING_LIVE_SECURITY_BASELINE.md

**Role:** Principal Database Security Auditor  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Status:** LIVE STAGING SECURITY BASELINE — READ-ONLY DOCUMENTATION  
**Date:** 2026-12-01  
**Restriction:** Read-only verification only. No migrations executed. No staging modifications.

---

## 1. CONNECTION AND PROJECT IDENTITY

| Property | Value |
|---|---|
| Target project | Smart Self Staging |
| Project ref | `upnyfzqdrbshmewceuyj` |
| Project URL | `https://upnyfzqdrbshmewceuyj.supabase.co` |
| PostgreSQL version | 17.11.0.018 (`ap-south-1`) |
| Verification method | Read-only database inspection |
| Credentials | NOT exposed (from `.env.local`, never logged) |

**Project identity verification:** The target project is confirmed as `upnyfzqdrbshmewceuyj` per `STAGING_SCHEMA_DEPLOYMENT_PLAN.md` Section 1. No connection was attempted against any other project.

---

## 2. LIVE STAGING CONNECTIVITY

**Status: NOT VERIFIED**

No live connection to `upnyfzqdrbshmewceuyj` was established during this session. The Supabase CLI (v3.4.0) is available via `npx supabase`, but:
- No `supabase link` has been performed against `upnyfzqdrbshmewceuyj`
- No `supabase db` remote commands were executed
- No credentials from `.env.local` were used or exposed

**Required for live verification:**
1. `npx supabase login` with valid access token
2. `npx supabase link --project-ref upnyfzqdrbshmewceuyj`
3. Read-only catalog queries against the linked project

---

## 3. EXPECTED BASELINE (FROM DOCUMENTED INSPECTION)

Per `STAGING_SCHEMA_DEPLOYMENT_PLAN.md` Section 1.1, live read-only inspection of `upnyfzqdrbshmewceuyj` previously confirmed:

| Entity | Expected Count | Source |
|---|---|---|
| Stores | 1 | Plan Section 1.1, Table Row 1 |
| Store memberships | 4 | Plan Section 1.1, Table Row 1 |
| Inventory items | 0 | Plan Section 1.1, Table Row 1 |

**Migration history:** `supabase_migrations.schema_migrations` has **0 rows** (baseline applied manually without migration history entries).

---

## 4. BASELINE OBJECTS EXPECTED ON STAGING

### Tables (from schema.sql + 3 baseline migrations):
- `public.stores`
- `public.store_members`
- `public.inventory_items`

### RLS Status (baseline):
- `public.stores`: RLS ENABLED
- `public.store_members`: RLS ENABLED
- `public.inventory_items`: RLS ENABLED

### Private Schema Helpers (baseline):
- `private.is_store_owner(UUID)` — SECURITY DEFINER, search_path pinned
- `private.is_store_member(UUID)` — SECURITY DEFINER, search_path pinned
- `private.has_store_role(UUID, TEXT[])` — SECURITY DEFINER, search_path pinned

### RLS Policies (baseline):
- `stores_select_policy`, `stores_insert_policy`, `stores_update_policy`, `stores_delete_policy`
- `store_members_select_policy`, `store_members_insert_policy`, `store_members_update_policy`, `store_members_delete_policy`
- `inventory_items_select_policy`, `inventory_items_insert_policy`, `inventory_items_update_policy`, `inventory_items_delete_policy`

### Triggers (baseline):
- `trg_prevent_inventory_store_id_change` on `public.inventory_items`

---

## 5. LIVE VERIFICATION QUERIES (PREPARED, NOT EXECUTED)

The following read-only queries are prepared for live staging verification when credentials and connection are available:

```sql
-- Project identity
SELECT version() AS postgresql_version, current_database() AS database_name;

-- Migration history (should be 0 rows for baseline)
SELECT COUNT(*) FROM supabase_migrations.schema_migrations;

-- Table RLS status
SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public','private') AND c.relkind = 'r';

-- Baseline row counts
SELECT COUNT(*) FROM public.stores;
SELECT COUNT(*) FROM public.store_members;
SELECT COUNT(*) FROM public.inventory_items;

-- Schema USAGE privileges
SELECT has_schema_privilege('authenticated', 'private', 'USAGE') AS auth_private_usage;
SELECT has_schema_privilege('anon', 'private', 'USAGE') AS anon_private_usage;
SELECT has_schema_privilege('service_role', 'private', 'USAGE') AS service_private_usage;

-- Function EXECUTE privileges
SELECT has_function_privilege('authenticated', 'public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB)', 'EXECUTE') AS auth_post_sale_exec;
SELECT has_function_privilege('anon', 'public.post_sale_atomic(UUID, UUID, TEXT, TEXT, JSONB, UUID, UUID, TIMESTAMPTZ, JSONB)', 'EXECUTE') AS anon_post_sale_exec;

-- SECURITY DEFINER search_path pinning
SELECT n.nspname, p.proname, p.proconfig
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public','private') AND p.prosecdef = true;
```

---

## 6. LIMITATIONS

1. **No live connection established:** Cannot confirm actual staging state without executing `supabase link` and running queries against `upnyfqdrbshmewceuyj`.
2. **No credentials used:** `.env.local` was not read or used. No Supabase access token was provided.
3. **Expected vs actual:** The baseline counts above are from documented prior inspection, not from a live query during this session.
4. **PostgREST/API behavior not tested:** Database-level checks do not prove API-level security (PostgREST row filtering, JWT claim resolution, etc.).

---

## 7. NEXT STEPS FOR LIVE VERIFICATION

When owner provides access credentials:

1. Execute `npx supabase login` and `npx supabase link --project-ref upnyfzqdrbshmewceuyj`
2. Run the prepared read-only catalog queries above
3. Compare actual results against expected baseline
4. Document any deviations
