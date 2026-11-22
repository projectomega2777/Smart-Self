# KiranaAssist — Phase 4.1 Final Architecture Verification & Security Audit

**Date:** November 22, 2026  
**Status:** Audit Completed & Hardened Locally  
**Deliverable Document:** `PHASE_4_1_FINAL_ARCHITECTURE_AUDIT.md`  
**Hosted Migration Status:** **ZERO** migrations applied to hosted Supabase. All tests verified in local PostgreSQL/PGlite harnesses.  

---

## 1. Executive Summary

As required prior to authorizing Phase 5, an adversarial security, conversion-integrity, and data-protection audit was conducted across the entire Phase 1 through Phase 4 implementation of KiranaAssist.

This audit targeted the vulnerability surface of POS dispensation, atomic stock movement, transaction snapshot immutability, multi-tenant isolation, price list resolution, and offline sync replay. Multiple architectural vulnerabilities were discovered and resolved:
1. **Conversion Integrity Vulnerability (CRITICAL):** Database relied on client-supplied `unit_factor`, allowing a forged client payload to alter stock deductions (e.g. deducting 0.010 g instead of 10,000 g for 10 kg). Corrected with server-side authoritative factor verification.
2. **Cross-Tenant Data Disclosure (HIGH):** The idempotency check queried existing sales across all stores, exposing Store A's sale IDs, numbers, and amounts to Store B on duplicate key collisions. Corrected with strict tenant isolation (`42501`).
3. **Concurrent Idempotency Race Condition (HIGH):** Concurrent duplicate submissions raised unhandled PostgreSQL `unique_violation` (23505) errors. Corrected with concurrency-safe exception handling returning deterministic idempotent success.
4. **Historical Deletion Permissiveness (HIGH):** Store owners previously possessed RLS `DELETE` privileges on `sales` and `sale_items`. Corrected by dropping delete permissions and installing immutable `BEFORE DELETE` triggers (`23514`).
5. **Foreign Key Cascade Risk on Historical Sales (MEDIUM):** Deleting a price tier configured with `ON DELETE SET NULL` risked corrupting snapshot provenance. Corrected with `ON DELETE RESTRICT`.
6. **Unrestricted Function Execution (MEDIUM):** `post_sale_atomic` had execution permissions granted to `PUBLIC` and `anon`. Revoked explicitly and restricted strictly to `authenticated` and `service_role`.
7. **Identity Forgery in Overrides (HIGH):** Cashiers could claim a manager's user ID in `override_by`. Corrected by binding `created_by` and `override_by` directly to `auth.uid()`.
8. **Mathematical & Price Forgery (HIGH):** Line total calculations and catalog prices were not verified server-side against authoritative data. Corrected with server-side validation.
9. **Offline Replay Promotion Boundary (MEDIUM):** Expired promotions during delayed offline replay needed deterministic evaluation against transaction timestamps with bounded clock skew. Corrected.

All 12 required adversarial scenarios and 93 overall inventory test suite cases are passing (100%).

---

## 2. Inspected Source Files and Database Objects

### 2.1 Database Migrations & Procedures
- [supabase/migrations/20261119_unit_aware_foundation.sql](file:///d:/piyush%20workspace/supabase/migrations/20261119_unit_aware_foundation.sql) (Phase 1/1.1 base schema & triggers)
- [supabase/migrations/20261119_procurement_grn_unit_aware.sql](file:///d:/piyush%20workspace/supabase/migrations/20261119_procurement_grn_unit_aware.sql) (Phase 2 GRN & procurement intake)
- [supabase/migrations/20261120_pos_smart_billing_unit_aware.sql](file:///d:/piyush%20workspace/supabase/migrations/20261120_pos_smart_billing_unit_aware.sql) (Phase 3 sales & dispensation)
- [supabase/migrations/20261120_tiered_pricing_engine.sql](file:///d:/piyush%20workspace/supabase/migrations/20261120_tiered_pricing_engine.sql) (Phase 4 pricing tiers & policies)
- [supabase/migrations/20261122_phase4_1_architecture_hardening.sql](file:///d:/piyush%20workspace/supabase/migrations/20261122_phase4_1_architecture_hardening.sql) (Phase 4.1 security remediation migration)
- Database Function: `public.post_sale_atomic`
- Database Triggers: `trg_sales_prevent_delete`, `trg_sale_items_prevent_delete`, `trg_sale_items_store_consistency`, `trg_sale_items_immutable_snapshot`

### 2.2 Client Core Modules
- [src/lib/units.ts](file:///d:/piyush%20workspace/src/lib/units.ts)
- [src/lib/pricing-engine.ts](file:///d:/piyush%20workspace/src/lib/pricing-engine.ts)
- [src/lib/sales-service.ts](file:///d:/piyush%20workspace/src/lib/sales-service.ts)
- [src/lib/storage.ts](file:///d:/piyush%20workspace/src/lib/storage.ts)
- [src/lib/types.ts](file:///d:/piyush%20workspace/src/lib/types.ts)
- [src/lib/mutation-queue.ts](file:///d:/piyush%20workspace/src/lib/mutation-queue.ts)

---

## 3. Findings, Vulnerability Analysis, and Remediations

### Finding 1: Client-Controlled Conversion Factors (CRITICAL)
- **Vulnerability:** In `post_sale_atomic`, the procedure accepted `unit_factor` directly from the client JSON (`item_elem->>'unit_factor'`) and used it to calculate `quantity_base := ROUND((v_quantity * v_unit_factor), 3)`. A compromised or tampered client could transmit `unit_factor = 0.001` for a 10 kg Basmati Rice sale, causing the database to deduct only 0.010 g instead of 10,000 g.
- **Severity:** Critical (Inventory stock manipulation & financial loss)
- **Remediation:** In [supabase/migrations/20261122_phase4_1_architecture_hardening.sql](file:///d:/piyush%20workspace/supabase/migrations/20261122_phase4_1_architecture_hardening.sql), `post_sale_atomic` now queries the locked `inventory_items` row and computes the authoritative `expected_unit_factor` based on catalog configuration (`base_unit`, `stock_unit_factor`, `pack_size_base`). If the client's `unit_factor` deviates by more than `0.000001`, or if the requested unit is dimensionally incompatible, the procedure aborts with `23514`.

### Finding 2: Cross-Tenant Data Disclosure via Idempotency Collision (HIGH)
- **Vulnerability:** The idempotency check previously queried `WHERE id = p_sale_id OR idempotency_key = p_idempotency_key` without filtering by `store_id`. If Store B submitted a sale with an ID or idempotency key already belonging to Store A, the function returned Store A's sale ID, sale number, and total financial amount in the response payload.
- **Severity:** High (Multi-tenant cross-store privacy breach)
- **Remediation:** The procedure now fetches `store_id` of the existing sale. If `v_existing_store_id IS DISTINCT FROM p_store_id`, it raises a security exception (`Security Violation: Sale ID or idempotency key belongs to another store`, `42501`), blocking all cross-store data leakage.

### Finding 3: Concurrency Race Condition on Duplicate Submissions (HIGH)
- **Vulnerability:** When two identical requests were submitted concurrently, both could pass the initial `SELECT ... WHERE id = p_sale_id` before either committed. The second request then failed with an unhandled unique constraint exception (`23505`).
- **Severity:** High (Checkout failure and cashier interruption on mobile retry)
- **Remediation:** The header insertion in `post_sale_atomic` is wrapped in a `BEGIN ... EXCEPTION WHEN unique_violation THEN` block. If a concurrent insert races, it intercepts the error, validates tenant ownership, and cleanly returns the idempotent `already_processed` result with the committed sale details.

### Finding 4: Insecure Deletion Permissions on Historical Sales (HIGH)
- **Vulnerability:** RLS policies on `public.sales` and `public.sale_items` permitted store owners to `DELETE` completed sales, destroying the historical financial ledger and creating untracked discrepancies with `stock_movements`.
- **Severity:** High (Audit trail tampering and financial non-repudiation failure)
- **Remediation:** Added `prevent_sale_deletion()` triggers to `public.sales` and `public.sale_items` that raise `23514` on any delete attempt. Replaced RLS `DELETE` policies with `USING (false)`. All cancellations must use auditable return/refund operations.

### Finding 5: Cascading Price Tier Deletion (MEDIUM)
- **Vulnerability:** `sale_items.price_tier_id` was configured with `ON DELETE SET NULL`. If an admin deleted a price tier, historical sales lost their tier linkage.
- **Severity:** Medium (Loss of historical audit provenance)
- **Remediation:** Replaced the foreign key constraint with `ON DELETE RESTRICT`. Merchants cannot hard-delete price tiers referenced by historical sales; they must deactivate them via `is_active = false`.

### Finding 6: Unrestricted RPC Execution Privileges (MEDIUM)
- **Vulnerability:** PostgreSQL defaults grant `EXECUTE` on new functions to `PUBLIC`. `post_sale_atomic` was callable by `anon` users.
- **Severity:** Medium (Unauthorized execution surface)
- **Remediation:** Explicitly ran `REVOKE ALL ON FUNCTION public.post_sale_atomic ... FROM PUBLIC;` and `REVOKE ALL ... FROM anon;`, granting execution strictly to `authenticated` and `service_role`.

### Finding 7: Impersonation in Manual Price Overrides (HIGH)
- **Vulnerability:** Cashiers performing manual discounts could pass arbitrary manager UUIDs in `override_by`.
- **Severity:** High (Audit trail falsification)
- **Remediation:** If `auth.uid()` is present:
  - If caller is not owner/manager and store policy disallows cashier overrides (`allow_cashier_override = false`), rejected with `42501`.
  - If cashier override is allowed, `override_by` is bound to `auth.uid()`, preventing cashiers from forging a manager's identity.
  - `created_by` on the sale header is unconditionally bound to `auth.uid()`.

### Finding 8: Client-Side Pricing Manipulation & Math Invariants (HIGH)
- **Vulnerability:** The procedure did not verify that `total = quantity * unit_price - discount` or that `unit_price` matched the catalog/tier price.
- **Severity:** High (Zero-rupee or discounted checkout exploitation)
- **Remediation:** Server-side recalculation enforces:
  - `ABS(total - (quantity * unit_price - discount)) <= 0.01` (`23514`).
  - If `applied_price_type = 'base'`, `unit_price` must match `inv_row.selling_price` scaled to the sale unit.
  - If `applied_price_type IN ('tier', 'promo')`, `unit_price` must match the tier price.

### Finding 9: Offline Replay Promotion Timing (MEDIUM)
- **Vulnerability:** When sales recorded offline during an active promotion were replayed after promotion expiry, the database evaluated `now()` and rejected valid historical transactions, or conversely, clients could claim promotions retroactively without timestamp validation.
- **Severity:** Medium (Offline synchronization failure)
- **Remediation:** Added `p_created_at TIMESTAMPTZ` parameter to `post_sale_atomic`. The database bounds transaction skew (rejecting timestamps > 10 min in future or > 30 days in past) and verifies tier validity against the transaction effective timestamp (`v_effective_at`). Transactions recorded while a promotion was active are accepted; transactions recorded after expiration are rejected.

---

## 4. Adversarial Verification Test Suite Results

The dedicated adversarial test suite [tests/inventory/phase4.1-architecture-verification.test.mjs](file:///d:/piyush%20workspace/tests/inventory/phase4.1-architecture-verification.test.mjs) was executed against an embedded PostgreSQL/PGlite instance with realistic auth, store membership, and RLS contexts.

| # | Test Scenario | Threat Vector Tested | Result |
|---|---|---|---|
| **1** | **Concurrent Duplicate Submissions** | Race condition with identical `sale_id` and `idempotency_key` | **PASS** (Idempotent success, stock deducted once) |
| **2** | **Duplicate Idempotency Key Across Stores** | Tenant collision / cross-store reconnaissance | **PASS** (Rejected with `42501`, no data leaked) |
| **3** | **Forged Conversion Factor** | Tampered client `unit_factor: 0.001` for 10 kg rice | **PASS** (Detected authoritative mismatch, rejected `23514`) |
| **4** | **Forged Sale Price & Math Mismatch** | Client forged `total: 50` for `2 * 100`, or forged catalog unit price | **PASS** (Math & base price tamper rejected `23514`) |
| **5** | **Forged Override Identity** | Cashier attempting to forge manager's UUID as `override_by` | **PASS** (Bound to `auth.uid()`, rejected if policy forbids) |
| **6** | **Unauthorized RPC Execution** | User from Store B executing `post_sale_atomic` on Store A | **PASS** (Rejected with `42501` Security Violation) |
| **7** | **Attempted Deletion of Completed Sales** | Direct `DELETE FROM public.sales` / `sale_items` | **PASS** (Blocked by `prevent_sale_deletion` trigger `23514`) |
| **8** | **Cross-Store Price-Tier References** | Sale in Store A referencing a tier owned by Store B | **PASS** (Store mismatch detected, rejected `42501`) |
| **9** | **Promotion Expiry in Offline Replay** | Replay of valid offline promo vs post-expiry claim | **PASS** (Valid replay accepted; post-expiry rejected `23514`) |
| **10** | **Concurrent Sales & Stock Depletion** | Two concurrent sales exceeding available inventory | **PASS** (First succeeds, second fails `23514`, no negative stock) |
| **11** | **Failed Multi-Item Sale Rollback** | Sale with 1 valid item and 1 invalid item (excess qty) | **PASS** (Atomic rollback; valid item stock not deducted) |
| **12** | **Historical Snapshot Tampering** | Post-commit `UPDATE public.sale_items` (price/qty) | **PASS** (Rejected with `23514` Snapshot Immutable) |

---

## 5. Full Regression & Build Verification

```
> node --experimental-strip-types --test tests/inventory/*.test.mjs
✔ phase1-unit-aware.test.mjs (12 tests)
✔ phase1.1-architecture-verification.test.mjs (14 tests)
✔ phase2-procurement-grn.test.mjs (19 tests)
✔ phase3-pos-billing.test.mjs (20 tests)
✔ phase4-tiered-pricing.test.mjs (15 tests)
✔ phase4.1-architecture-verification.test.mjs (13 tests)
ℹ tests 93
ℹ suites 0
ℹ pass 93
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
Total Duration: 100.6s

> npm run test:voice
✔ Spoken quantity parsing (13 tests)
ℹ pass 13
ℹ fail 0

> npx tsc --noEmit
Exit code: 0 (No compilation errors)

> npm run build
✓ Compiled successfully
✓ Generating static pages (22/22)
✓ Finalizing page optimization
Exit code: 0
```

---

## 6. Remaining Limitations & Architectural Boundaries

1. **Transaction Reversal / Refund Workflow:** Deletions are strictly prohibited. In Phase 5, an explicit credit note or sale return transaction flow will be integrated to handle customer returns with ledger reversals.
2. **Offline Replay Clock Skew Limit:** Offline replay requires timestamps within 30 days. Devices that remain offline for longer than 30 days will require manager authorization to sync historical queues.
3. **Compound BOGO Promotions:** Promos currently model unit price discounts. Multi-item bundle rules (e.g., Buy 1 Get 1 Free across different SKUs) remain deferred to future promotion extensions.

---

## 7. Migration Safety & Governance Confirmation

> [!IMPORTANT]
> **No migrations have been applied to the hosted Supabase production instance.**  
> The hardening script [supabase/migrations/20261122_phase4_1_architecture_hardening.sql](file:///d:/piyush%20workspace/supabase/migrations/20261122_phase4_1_architecture_hardening.sql) has been created and validated exclusively against local embedded test databases. Phase 5 work has not commenced.
