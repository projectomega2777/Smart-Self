# STAGING_READ_ONLY_VERIFICATION_PACKAGE.sql

**Role:** Principal Database Security Engineer  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Status:** READ-ONLY STAGING VERIFICATION PACKAGE — PREPARED, NOT EXECUTED  
**Date:** 2026-12-01  
**Restriction:** SELECT-only inspection. No DDL, DML, GRANT, REVOKE, or migration execution.  
**Prerequisite:** Live staging access credentials required. No credentials are currently available.

---

## 1. PROJECT IDENTITY VERIFICATION

**IMPORTANT:** Before running any query, the operator must confirm the target project is:

`upnyfzqdrbshmewceuyj`

`https://upnyfzqdrbshmewceuyj.supabase.co`

No query should be run against any other project.

---

## 2. PREREQUISITES FOR LIVE EXECUTION

| Requirement | Description |
|---|---|
| Database connection | `psql` or Supabase SQL Editor connected to `upnyfzqdrbshmewceuyj` |
| Catalog privileges | Sufficient privileges to query `pg_class`, `pg_proc`, `pg_namespace`, `pg_roles`, `pg_auth_members`, `information_schema`, `pg_policies`, `supabase_migrations.schema_migrations` |
| Supabase CLI | `npx supabase` v3.4.0 available (for `supabase link` if needed) |
| Credentials | Staging access credentials from `.env.local` (never exposed in this file) |

---

## 3. READ-ONLY VERIFICATION QUERIES

### 3.1 Database connectivity and project identity

```sql
-- Confirm PostgreSQL version and database identity
SELECT
    version() AS postgresql_version,
    current_database() AS database_name,
    current_user AS effective_user,
    session_user AS session_login_user,
    now() AT TIME ZONE 'UTC' AS verification_timestamp_utc;
```

Expected: PostgreSQL 17.11.0.018, database on `upnyfzqdrbshmewceuyj`.

### 3.2 Migration history (should be 0 rows for baseline)

```sql
SELECT COUNT(*) AS migration_history_rows
FROM supabase_migrations.schema_migrations;
```

Expected: 0 rows (baseline applied manually without migration history entries).

### 3.3 Table inventory and RLS status

```sql
SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND c.relkind = 'r'
ORDER BY n.nspname, c.relname;
```

Expected: 21 tables after migration, all with `rls_enabled = true`. Sensitive tables (`sales`, `sale_items`, `stock_movements`, `offline_authorization_tickets`, `private.*`) should have `force_rls = true`.

### 3.4 Baseline data counts (should match documented baseline)

```sql
SELECT 'stores' AS entity, COUNT(*) AS count FROM public.stores
UNION ALL
SELECT 'store_members', COUNT(*) FROM public.store_members
UNION ALL
SELECT 'inventory_items', COUNT(*) FROM public.inventory_items;
```

Expected:
| Entity | Count |
|---|---|
| stores | 1 |
| store_members | 4 |
| inventory_items | 0 |

### 3.5 Function inventory (signatures, owners, security, search_path)

```sql
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS signature,
    pg_get_userbyid(p.proowner) AS function_owner,
    p.prosecdef AS security_definer,
    CASE
        WHEN p.proconfig IS NOT NULL AND array_to_string(p.proconfig, ',') LIKE '%search_path=%'
        THEN 'PINNED'
        ELSE 'UNPINNED'
    END AS search_path_status
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'private')
  AND p.prorettype <> 'trigger'::regtype
ORDER BY n.nspname, p.proname;
```

Expected: 17 functions, all SECURITY DEFINER functions have `search_path_status = 'PINNED'`.

### 3.6 Function EXECUTE privileges (key RPCs)

```sql
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS signature,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
    has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
      'invite_store_member_by_email',
      'revoke_store_invitation',
      'my_store_invitations',
      'accept_store_invitation',
      'post_grn_receipt_atomic',
      'post_purchase_return_atomic',
      'post_sale_atomic',
      'cancel_sale_atomic',
      'issue_offline_authorization_ticket'
  )
ORDER BY p.proname;
```

Expected results based on migration analysis:

| Function | anon | authenticated | service_role |
|---|---|---|---|
| invite_store_member_by_email | false | true | false (no direct grant) |
| revoke_store_invitation | false | true | false |
| my_store_invitations | false | true | false |
| accept_store_invitation | false | true | false |
| post_grn_receipt_atomic | false | true | true |
| post_purchase_return_atomic | false | true | true |
| post_sale_atomic | false | true | true |
| cancel_sale_atomic | false | true | false (directly revoked, but may inherit from authenticated) |
| issue_offline_authorization_ticket | false | true | false (directly revoked) |

Note: `cancel_sale_atomic` service_role result may be `true` due to role inheritance from `authenticated` — see C-17 root cause analysis.

### 3.7 Schema USAGE privileges

```sql
SELECT
    n.nspname AS schema_name,
    r.rolname AS role_name,
    has_schema_privilege(r.oid, n.oid, 'USAGE') AS has_usage,
    has_schema_privilege(r.oid, n.oid, 'CREATE') AS has_create
FROM pg_namespace n
CROSS JOIN pg_roles r
WHERE n.nspname IN ('public', 'private')
  AND r.rolname IN ('anon', 'authenticated', 'service_role')
ORDER BY n.nspname, r.rolname;
```

Expected:
| Schema | anon USAGE | authenticated USAGE | service_role USAGE |
|---|---|---|---|
| public | true | true | true |
| private | false | false | true |

### 3.8 Table privileges (key tables)

```sql
SELECT
    grantee,
    table_schema,
    table_name,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.table_privileges
WHERE table_schema IN ('public', 'private')
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
  AND table_name IN (
      'stores', 'store_members', 'store_invitations', 'inventory_items',
      'sales', 'sale_items', 'stock_movements', 'offline_authorization_tickets',
      'product_price_tiers', 'store_pricing_policies'
  )
GROUP BY grantee, table_schema, table_name
ORDER BY table_schema, table_name, grantee;
```

### 3.9 RLS policy inventory

```sql
SELECT
    schemaname,
    tablename,
    policyname,
    permissive,
    roles,
    cmd,
    qual,
    with_check
FROM pg_policies
WHERE schemaname IN ('public', 'private')
ORDER BY schemaname, tablename, cmd, policyname;
```

### 3.10 SECURITY DEFINER functions with unpinned search_path (should be empty)

```sql
SELECT
    n.nspname AS schema_name,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS signature
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'private')
  AND p.prosecdef = true
  AND (p.proconfig IS NULL OR array_to_string(p.proconfig, ',') NOT LIKE '%search_path=%');
```

Expected: 0 rows (all SECURITY DEFINER functions pin search_path).

### 3.11 Role membership for service_role

```sql
SELECT
    r1.rolname AS member_role,
    r2.rolname AS parent_role
FROM pg_auth_members g
JOIN pg_roles r1 ON r1.oid = g.member
JOIN pg_roles r2 ON r2.oid = g.roleid
WHERE r1.rolname = 'service_role'
ORDER BY r2.rolname;
```

Expected: `service_role` is a member of `anon` and `authenticated`.

---

## 4. ACCESS REQUIREMENTS PER CHECK

| Check | Requires |
|---|---|
| Database connectivity | Database connection access |
| Migration history | Catalog privileges |
| Table inventory | Catalog privileges |
| Baseline data counts | SELECT on tables |
| Function inventory | Catalog privileges |
| Function EXECUTE privileges | Catalog privileges |
| Schema USAGE privileges | Catalog privileges |
| Table privileges | Catalog privileges |
| RLS policy inventory | Catalog privileges |
| SECURITY DEFINER search_path | Catalog privileges |
| Role membership | Catalog privileges |

All checks can be performed via Supabase SQL Editor or `psql` with appropriate catalog read privileges. No PostgREST/API access or Supabase Auth credentials are required for these database-level checks.

**Important:** Database-level checks do NOT prove API-level security (PostgREST row filtering, JWT claim resolution). Separate API-level testing would be required.

---

## 5. EXPECTED OUTPUTS SUMMARY

| Check | Expected Result |
|---|---|
| PostgreSQL version | 17.11.0.018 |
| Migration history rows | 0 |
| Tables with RLS | All 21 (after migration), rls_enabled = true |
| Sensitive tables FORCE RLS | sales, sale_items, stock_movements, offline_authorization_tickets, private.* |
| Stores count | 1 |
| Store members count | 4 |
| Inventory items count | 0 |
| Functions count | 17 (after migration) |
| Unpinned SECURITY DEFINER functions | 0 |
| anon private schema USAGE | false |
| authenticated private schema USAGE | false |
| service_role private schema USAGE | true |

---

## 6. LIMITATIONS

1. **No live connection established:** This package is prepared but not executed. Live staging access credentials are required.
2. **Database-level only:** These queries inspect PostgreSQL catalog objects. They do not test PostgREST API behavior, JWT claim resolution, or Supabase Auth integration.
3. **No credentials used:** `.env.local` was not read or used. No access tokens were provided.
4. **Expected vs actual:** Expected results are based on migration file analysis and disposable PostgreSQL 17 testing. Actual live results may differ.
