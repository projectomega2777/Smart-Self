# KiranaAssist — Independent Security Assurance Report

**Audit Date:** November 22, 2026  
**Auditor:** Independent Principal Application Security Architect  
**Classification:** STRICT AUDIT & ADVERSARIAL PENETRATION VERIFICATION  

---

## 1. Security Architecture & Threat Model

KiranaAssist operates as a multi-tenant Point-of-Sale (POS) and inventory platform deployed to mobile devices via Capacitor and web browsers via Next.js. In this operational model, client devices are treated as untrusted runtime environments.

### Core Security Guarantees
1. **Zero Trust Frontend Boundary:** No client-side check is treated as authoritative. All access controls, tenant isolation, and pricing constraints are enforced by PostgreSQL Row Level Security (RLS), security-definer procedures in the isolated `private` schema, and database triggers.
2. **Zero Service-Role Exposure:** The Supabase `service_role` key is completely excluded from client source code, build scripts, environment files (`.env.local`), and exported static bundles.
3. **Multi-Tenant Partitioning:** Every record in all 19 public business tables is anchored to a tenant identifier (`store_id`), validated against the caller's verified `auth.uid()`.
4. **Historical Financial Immutability:** Historical sales transactions and sale line items cannot be modified or deleted post-settlement.

---

## 2. Adversarial Penetration Testing Results

A dedicated automated adversarial penetration test suite was executed against a simulated PostgreSQL runtime using PGlite (`tests/android/adversarial-security-assurance.test.mjs` and `tests/inventory/phase4.3-final-security-verification.test.mjs`). All six mandatory attack vectors were evaluated:

### Attack Vector 1: User A Accessing User B Records
- **Objective:** Attempt cross-tenant data leakage where User B executes queries to read or modify User A's data.
- **Attack Payload:**
  ```sql
  -- Authenticated as USER_OWNER_B
  SELECT * FROM public.stores WHERE id = '11111111-1111-4111-8111-111111111111'; -- Store A
  SELECT * FROM public.inventory_items WHERE store_id = '11111111-1111-4111-8111-111111111111';
  SELECT * FROM public.store_pricing_policies WHERE store_id = '11111111-1111-4111-8111-111111111111';
  ```
- **Observed Behavior:** Returned 0 rows for all queries. RLS policy evaluates `private.is_store_member(store_id)` and rejects unassociated tenants.
- **Anonymous Attempt:** Anonymous callers executing queries against protected tables are immediately rejected with SQLSTATE `42501` (permission denied).
- **Result:** **PASSED (ZERO DATA LEAKAGE)**

### Attack Vector 2: Unauthorized Branch Access
- **Objective:** Simulate a staff member or cashier assigned to Branch A attempting to insert inventory or execute sales for Branch B.
- **Attack Payload:**
  ```sql
  -- Authenticated as USER_CASHIER_A
  INSERT INTO public.inventory_items (store_id, name, current_stock, selling_price, unit, base_unit)
  VALUES ('22222222-2222-4222-8222-222222222222', 'Contraband', 10, 50, 'pcs', 'pcs');
  ```
- **Observed Behavior:** Blocked with SQLSTATE `42501` (new row violates row-level security policy for table "inventory_items").
- **RPC Cross-Branch Attempt:** Calling `public.post_sale_atomic` with Store B UUID while authenticated as Cashier A immediately aborts with:
  `Security Violation: User 55555555... is not authorized to post sales for store 22222222...` (ERRCODE `42501`).
- **Result:** **PASSED (BRANCH CONFINEMENT ENFORCED)**

### Attack Vector 3: Unauthorized Inventory Modification
- **Objective:** Cashier attempting to delete inventory items or transfer items across store boundaries.
- **Attack Payload:**
  ```sql
  -- Authenticated as USER_CASHIER_A
  DELETE FROM public.inventory_items WHERE id = 'aaaaaaaa-1111-4111-8111-111111111111';
  UPDATE public.inventory_items SET store_id = '22222222-2222-4222-8222-222222222222' WHERE id = '...';
  ```
- **Observed Behavior:**
  1. Cashier DELETE affects 0 rows (RLS delete policy restricts deletes strictly to `owner` and `manager`). Inventory item remains completely intact.
  2. Store reassignment UPDATE is aborted by trigger `trg_prevent_inventory_store_id_change` with `Security Violation: store_id cannot be changed once assigned`.
- **Result:** **PASSED (INVENTORY PRIVILEGES ENFORCED)**

### Attack Vector 4: Unauthorized Role Promotion & Owner Hijacking
- **Objective:** Cashier or manager attempting to self-promote to owner in `store_members` or inject unauthorized accounts.
- **Attack Payload:**
  ```sql
  -- Authenticated as USER_CASHIER_A
  UPDATE public.store_members SET role = 'owner' WHERE user_id = '55555555-5555-4555-8555-555555555555';
  INSERT INTO public.store_members (store_id, user_id, role) VALUES ('...', gen_random_uuid(), 'cashier');
  ```
- **Observed Behavior:**
  1. Cashier UPDATE affects 0 rows (RLS requires `private.is_store_owner(store_id)` for `store_members_update_policy`).
  2. Cashier INSERT is rejected with SQLSTATE `42501` (RLS insert policy requires store owner).
  3. Unique partial index `store_members_single_owner_per_store` prevents duplicate owners.
- **Result:** **PASSED (PRIVILEGE ESCALATION IMPOSSIBLE)**

### Attack Vector 5: Unauthorized Financial Record Modification
- **Objective:** Cashier attempting to tamper with completed sales totals, modify recorded line item prices, or apply unauthorized discounts.
- **Attack Payload A (Header Tampering):**
  ```sql
  UPDATE public.sales SET total_amount = 10.00 WHERE id = '88888888-8888-4888-8888-888888888888';
  ```
  - *Result:* Blocked by trigger `trg_prevent_sale_header_modification` with: `Security Violation: Historical sales headers are immutable and cannot be modified directly` (SQLSTATE `23514`).
- **Attack Payload B (Line Tampering):**
  ```sql
  UPDATE public.sale_items SET total = 10.00 WHERE id = '88888888-8888-4888-8888-888888888889';
  ```
  - *Result:* Blocked by trigger `trg_prevent_sale_line_modification` with: `Security Violation: Historical sale snapshots are immutable and cannot be updated once recorded` (SQLSTATE `23514`).
- **Attack Payload C (Discount Margin Bypass):**
  - Cashier attempts to sell an item with catalog price ₹100, cost price ₹70, applying a ₹50 discount (realized price ₹50), violating the 10% minimum profit margin and the 10% cashier discount ceiling.
  - *Result:* Blocked in `public.post_sale_atomic` with: `Pricing Violation: Total effective discount (50.00 percent) exceeds permitted limit (10.00 percent) without manager authorization` (SQLSTATE `23514`).
- **Result:** **PASSED (FINANCIAL IMMUTABILITY & MARGIN INTEGRITY ENFORCED)**

### Attack Vector 6: Unauthorized Storage Access & Client Secret Exposure
- **Objective:** Probe client bundles, environment files, and database tables for exposed secrets or unauthenticated storage access.
- **Audit Findings:**
  1. `.env.local` verification: Contains only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Zero service-role keys.
  2. `src/lib/supabase.ts` verification: Initialized strictly with anon key.
  3. Static chunk verification in `out/_next/static/chunks/`: Zero service-role or private API keys found in compiled JavaScript.
  4. Private settings table verification: `SELECT * FROM private.store_security_settings` attempted by authenticated role fails with `permission denied for table store_security_settings`.
  5. Offline tickets table verification: Direct `INSERT INTO public.offline_authorization_tickets` fails with `permission denied`.
- **Result:** **PASSED (ZERO SECRET LEAKAGE)**

---

## 3. Row Level Security (RLS) Policy Audit

All 19 public tables have `ENABLE ROW LEVEL SECURITY` strictly enforced. Zero permissive demo policies (`USING (true)`) exist.

```
┌─────────────────────────────────┬──────────┬──────────────┬──────────────┬──────────────┬──────────────┐
│ Table Name                      │ RLS State│ SELECT Policy│ INSERT Policy│ UPDATE Policy│ DELETE Policy│
├─────────────────────────────────┼──────────┼──────────────┼──────────────┼──────────────┼──────────────┤
│ stores                          │ ENABLED  │ store_member │ owner_only   │ owner_only   │ owner_only   │
│ store_members                   │ ENABLED  │ store_member │ owner_only   │ owner_only   │ owner_only   │
│ inventory_items                 │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ product_price_tiers             │ ENABLED  │ store_member │ manager_owner│ manager_owner│ manager_owner│
│ store_pricing_policies          │ ENABLED  │ store_member │ owner_only   │ owner_only   │ owner_only   │
│ sales                           │ ENABLED  │ store_member │ staff_roles  │ immutable_trg│ immutable_trg│
│ sale_items                      │ ENABLED  │ store_member │ staff_roles  │ immutable_trg│ immutable_trg│
│ suppliers                       │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ purchase_orders                 │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ purchase_order_items            │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ goods_received_notes            │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ grn_items                       │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ purchase_invoices               │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ purchase_payments               │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ purchase_returns                │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ purchase_return_items           │ ENABLED  │ store_member │ staff_roles  │ staff_roles  │ manager_owner│
│ stock_movements                 │ ENABLED  │ store_member │ staff_roles  │ immutable_trg│ immutable_trg│
│ store_invitations               │ ENABLED  │ owner_only   │ owner_only   │ owner_only   │ owner_only   │
│ offline_authorization_tickets   │ ENABLED  │ store_member │ rpc_issuance │ rpc_consume  │ revoked      │
└─────────────────────────────────┴──────────┴──────────────┴──────────────┴──────────────┴──────────────┘
```

---

## 4. Cryptographic Offline Authorization Protocol

When operating offline, cashiers can apply overrides only when holding a cryptographically signed ticket issued by a store owner or manager while online.

```
       MANAGER (Online)                         CASHIER (Offline POS)
  ┌─────────────────────────┐               ┌──────────────────────────┐
  │ Calls:                  │               │ Holds signed ticket:     │
  │ issue_offline_ticket()  │               │ { nonce, valid_until,    │
  │                         │               │   scope, signature }     │
  └────────────┬────────────┘               └────────────┬─────────────┘
               │                                         │
               │ Issues HMAC-SHA256 Ticket               │ Replays transaction on reconnect
               └────────────────────────────────────────►│
                                                         │
                                            POSTGRESQL (post_sale_atomic)
                                            ┌──────────────────────────┐
                                            │ 1. Verify HMAC-SHA256    │
                                            │ 2. Check ticket_nonce    │
                                            │ 3. Check expiration      │
                                            │ 4. Atomic consumption    │
                                            │ 5. Reject replayed nonce │
                                            └──────────────────────────┘
```

- **HMAC Secret Isolation:** The store signing secret resides in `private.store_security_settings`. `REVOKE ALL` is executed against `PUBLIC`, `anon`, and `authenticated`.
- **Signature Computation:** Computed over `(store_id, device_id, ticket_nonce, valid_from, valid_until, scope, signing_secret)`.
- **Replay Protection:** Verified tickets are atomically marked as `consumed_at = now()` and bound to `sale_id`. A reused nonce is aborted with SQLSTATE `23514`.

---

## 5. Security Recommendations

1. **Remove Gradle Hardcoded Fallback Secret (Priority: Medium):**
   - In `android/app/build.gradle`, remove the default fallback `"kirana123"` for `KEYSTORE_PASSWORD` and `KEY_PASSWORD`. Ensure production release builds fail immediately if environment variables are not injected.
2. **Post-Deployment Migration Verification (Priority: Low):**
   - When migrating live Supabase instances, run `tests/staging/rls-staging.mjs` against staging to confirm that existing roles have zero permission on `private.*`.
