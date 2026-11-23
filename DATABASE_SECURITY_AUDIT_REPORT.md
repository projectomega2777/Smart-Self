# KiranaAssist — Database Security Audit Report
## Phase 4.4.1.2 Catalog Inspection & Privilege Verification

**Auditor:** Principal Software Engineer & Financial Systems Auditor  
**Date:** 2026-11-22  
**Target Architecture:** Supabase PostgreSQL / RLS Hardening  
**Verification Target:** `public.sales`, `public.sale_items`, `public.offline_authorization_tickets`, `private.cancellation_idempotency`, `public.stock_movements`, and related tables & SECURITY DEFINER routines.

---

## 1. Executive Summary

A comprehensive, zero-assumption audit of the effective PostgreSQL catalog was performed on database objects across the `public` and `private` schemas.

Key security findings resolved and verified:
1. **Cancellation Concurrency & Idempotency:** The race condition where inventory and sale mutations could precede idempotency key conflict detection has been eliminated. The key is now atomically reserved in `private.cancellation_idempotency` *before* any mutations occur.
2. **Execution Context Verification:** The flawed `CURRENT_USER = 'anon'` check inside `post_sale_atomic` has been completely eliminated. Identity verification now authoritatively evaluates `auth.role()` and `SESSION_USER`. Trusted service-role requests require positive verification and a valid store-member actor. Anonymous callers and unrecognized execution contexts fail closed with error `42501`.
3. **RLS & Permissive Policy Elimination:** Obsolete permissive policies (including `stock_movements_insert_policy`) were dropped. `FORCE ROW LEVEL SECURITY` is enforced across all sensitive financial and inventory tables.
4. **Table Privilege Boundaries:** Direct INSERT, UPDATE, and DELETE table privileges are revoked on `sales`, `sale_items`, `stock_movements`, `offline_authorization_tickets`, and `cancellation_idempotency` for client roles (`authenticated`, `anon`, `PUBLIC`). Client mutations can only proceed through audited, authorized SECURITY DEFINER RPCs.

---

## 2. Database Security Audit Matrix

| Object | Security Property | Expected State | Actual State | Evidence | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `public.sales` | RLS Enabled | `relrowsecurity = true` | `true` | `pg_class.relrowsecurity` | **VERIFIED** |
| `public.sales` | Force RLS | `relforcerowsecurity = true` | `true` | `pg_class.relforcerowsecurity` | **VERIFIED** |
| `public.sales` | Permissive Mutations | No permissive INSERT/UPDATE/DELETE | Dropped | `pg_policies` shows only `sales_select_policy` | **VERIFIED** |
| `public.sales` | Table Grants | SELECT to `authenticated`; No DML to client roles | `SELECT` only for authenticated; `ALL` revoked from anon/public | `information_schema.table_privileges` | **VERIFIED** |
| `public.sale_items` | RLS Enabled | `relrowsecurity = true` | `true` | `pg_class.relrowsecurity` | **VERIFIED** |
| `public.sale_items` | Force RLS | `relforcerowsecurity = true` | `true` | `pg_class.relforcerowsecurity` | **VERIFIED** |
| `public.sale_items` | Permissive Mutations | No permissive INSERT/UPDATE/DELETE | Dropped | `pg_policies` shows only `sale_items_select_policy` | **VERIFIED** |
| `public.sale_items` | Table Grants | SELECT to `authenticated`; No DML to client roles | `SELECT` only for authenticated; `ALL` revoked from anon/public | `information_schema.table_privileges` | **VERIFIED** |
| `public.offline_authorization_tickets` | RLS Enabled | `relrowsecurity = true` | `true` | `pg_class.relrowsecurity` | **VERIFIED** |
| `public.offline_authorization_tickets` | Force RLS | `relforcerowsecurity = true` | `true` | `pg_class.relforcerowsecurity` | **VERIFIED** |
| `public.offline_authorization_tickets` | Client Access | Zero client policies; direct table access revoked | No policies exist; `REVOKE ALL` from PUBLIC, anon, authenticated | `pg_policies` (0 rows), `table_privileges` (service_role only) | **VERIFIED** |
| `public.stock_movements` | RLS Enabled | `relrowsecurity = true` | `true` | `pg_class.relrowsecurity` | **VERIFIED** |
| `public.stock_movements` | Force RLS | `relforcerowsecurity = true` | `true` | `pg_class.relforcerowsecurity` | **VERIFIED** |
| `public.stock_movements` | Client DML Grants | Direct INSERT/UPDATE/DELETE revoked | Revoked; `SELECT` only for authenticated | `information_schema.table_privileges` | **VERIFIED** |
| `public.stock_movements` | Permissive INSERT Policy | Obsolete `stock_movements_insert_policy` dropped | Dropped in `20261127_phase_4_4_1_2_security_corrections.sql` | `pg_policies` has only `stock_movements_select_policy` | **VERIFIED** |
| `private.cancellation_idempotency` | Schema Isolation | Isolated in `private` schema | Placed in `private` | Catalog `pg_tables` | **VERIFIED** |
| `private.cancellation_idempotency` | RLS Enabled & Forced | `relrowsecurity = true`, `relforcerowsecurity = true` | `true`, `true` | `pg_class` inspection | **VERIFIED** |
| `private.cancellation_idempotency` | Table Grants | `REVOKE ALL` from PUBLIC, anon, authenticated; only service_role | Service role only | `information_schema.table_privileges` | **VERIFIED** |
| `private.cancellation_idempotency` | Store & Actor Columns | `store_id`, `status`, `created_by` present | Columns present | `information_schema.columns` | **VERIFIED** |
| `public.cancel_sale_atomic` | Idempotency Reservation Sequence | Reserve key in `cancellation_idempotency` BEFORE any mutations | Reservation is Step 4; mutations occur only at Steps 8-10 | PL/pgSQL function code inspection & `cancellation-concurrency.test.mjs` | **VERIFIED** |
| `public.cancel_sale_atomic` | Search Path Pinning | `SET search_path = ''` | `search_path=""` | `pg_proc.proconfig` | **VERIFIED** |
| `public.cancel_sale_atomic` | Execution Grants | Revoked from PUBLIC, anon; Granted to authenticated, service_role | Revoked from PUBLIC, anon; granted to authenticated, service_role | `information_schema.routine_privileges` | **VERIFIED** |
| `public.cancel_sale_atomic` | Caller Verification | Requires non-null `auth.uid()`, rejects anon role | Rejects missing `auth.uid()` & `auth.role() = 'anon'` (42501) | Test `5.2` in `service-role-identity-verification.test.mjs` | **VERIFIED** |
| `public.post_sale_atomic` | Identity Verification | Reject `CURRENT_USER = 'anon'`; positive verification of `service_role` | `auth.role() = 'service_role'` or `SESSION_USER` check | PL/pgSQL code inspection & Test `1.1-4.1` | **VERIFIED** |
| `public.post_sale_atomic` | Anonymous Calling | Fail closed with 42501 | Rejects with 42501 even if `p_created_by` is provided | Tests `3.1, 3.2, 4.1` | **VERIFIED** |
| `public.post_sale_atomic` | Service-Role Actor | Valid store-member actor required; missing/foreign rejected | Rejects missing actor (42501) & foreign actor (42501) | Tests `2.1, 2.2, 2.3` | **VERIFIED** |
| `public.post_sale_atomic` | Actor Impersonation | `p_created_by` must match authenticated `auth.uid()` | Rejects mismatch with 42501 | Test `1.3` | **VERIFIED** |
| `public.post_sale_atomic` | Pricing Override Binding | `override_by` must match verified caller identity | Rejects mismatched `override_by` with 42501 | Tests `B1, B2` in `phase4.4.1-security-corrections.test.mjs` | **VERIFIED** |
| `public.post_sale_atomic` | Search Path Pinning | `SET search_path = ''` | `search_path=""` | `pg_proc.proconfig` | **VERIFIED** |
| `public.issue_offline_authorization_ticket` | Caller Authorization | Owner/manager only; requires `auth.uid()` | Verified DB membership required | Tests `A1, A2` & Test `5.1` | **VERIFIED** |
| `public.issue_offline_authorization_ticket` | Search Path Pinning | `SET search_path = ''` | `search_path=""` | `pg_proc.proconfig` | **VERIFIED** |

---

## 3. Concurrency Lock Ordering & Deadlock Prevention Analysis

To eliminate deadlock potential and ensure consistent serialization across concurrent transactions, a strict three-tier locking hierarchy is enforced:

```
Tier 1: private.cancellation_idempotency (PK: idempotency_key)
  │
  ▼
Tier 2: public.sales (PK: id, FOR UPDATE)
  │
  ▼
Tier 3: public.inventory_items (PK: id, ORDER BY id ASC, FOR UPDATE)
```

### Invariants:
1. **Tier 1 (Idempotency Reservation):**
   - Transactions acquire an exclusive lock on the specific `idempotency_key` via primary key constraint insertion before any row locks or table updates are attempted.
   - If a duplicate key is presented, the losing transaction is blocked immediately at the index level until the winner commits or rolls back.
   - Upon release, the losing transaction re-reads the entry and either returns the stored result (if identical sale) or raises `23505` (if different sale), making zero mutations to inventory or sales.
2. **Tier 2 (Sale Row Lock):**
   - Locked explicitly via `SELECT ... FROM public.sales WHERE id = p_sale_id FOR UPDATE`.
   - If two different idempotency keys target the same sale concurrently, Tier 1 permits both keys, but Tier 2 serializes them on the sale row. The second transaction observes `status = 'cancelled'` and returns `already_cancelled` without duplicate stock restitution.
3. **Tier 3 (Inventory Item Locks):**
   - All inventory items in `cancel_sale_atomic` and `post_sale_atomic` are locked in strictly ascending primary key order:
     `ORDER BY si.inventory_item_id ASC FOR UPDATE`
   - Ascending item locking mathematically eliminates circular wait conditions (deadlocks) across transactions that mutate overlapping item sets in different order.

---

## 4. Conclusion

All inspected database objects satisfy their required security properties. No unintended permissive policies remain, client table mutations are fully blocked at the grant level, and SECURITY DEFINER RPCs enforce fail-closed identity verification with pinned search paths.
