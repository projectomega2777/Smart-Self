# KiranaAssist — Phase 4 Completion Report
## Price Lists & Multi-Unit Tiered Pricing

**Date:** November 20, 2026  
**Status:** Completed & Locally Verified  
**Next Step:** Awaiting Review & Phase 5 Authorisation  

---

## 1. Executive Summary

Phase 4 of the KiranaAssist Unit-Aware Inventory & Smart Billing architecture has been designed, implemented, and comprehensively verified locally. 

This phase introduces an enterprise-grade pricing engine for neighborhood kirana stores, supporting:
- **Multiple sale units** per inventory item with unit-specific price points.
- **Quantity-based price tiers** (e.g. bulk discounts for 5+ kg, 10+ packs).
- **Time-bounded promotional pricing** (e.g. festive festival discounts, weekend specials).
- **Controlled manual price overrides** with strict auditability (recorded cashier/manager identifier and reason).
- **Store-wide pricing guardrails** (cost-price floor enforcement, discount caps, minimum gross margin thresholds).
- **Immutable historical audit snapshots** on every sale line (`applied_price_type`, `price_tier_id`, `original_price`, `override_reason`, `override_by`, `margin_percent`).
- **Complete backward compatibility** preserving the existing single `selling_price` behavior for products without explicit tiers.
- **Atomic POS integration** with `post_sale_atomic`, idempotency, and resilient offline replay.
- **English & Hindi bilingual localization parity**.

All automated test suites (80/80 inventory tests, 13/13 voice tests), TypeScript compilation (0 errors), and the Next.js production build passed cleanly. **No migrations have been applied to hosted Supabase.**

---

## 2. Files Created and Modified

| Category | File Path | Description |
|---|---|---|
| **Database Migration** | [supabase/migrations/20261120_tiered_pricing_engine.sql](file:///d:/piyush%20workspace/supabase/migrations/20261120_tiered_pricing_engine.sql) | DDL for `product_price_tiers`, `store_pricing_policies`, extended `sale_items` snapshot columns, immutability trigger updates, RLS policies, and updated `post_sale_atomic` function. |
| **Type Definitions** | [src/lib/types.ts](file:///d:/piyush%20workspace/src/lib/types.ts) | Added `PriceTierType`, `AppliedPriceType`, `ProductPriceTier`, `StorePricingPolicy`, and extended `SaleLineItem` with pricing snapshot fields. |
| **Pricing Engine** | [src/lib/pricing-engine.ts](file:///d:/piyush%20workspace/src/lib/pricing-engine.ts) | Pure decimal-safe integer-paise pricing evaluation engine with tier precedence, promotion windows, guardrails, and margin calculation. |
| **Storage & Data Access** | [src/lib/storage.ts](file:///d:/piyush%20workspace/src/lib/storage.ts) | Added methods for reading and persisting price tiers and store pricing policies to Supabase and IndexedDB/localStorage. |
| **Sales Service & Billing** | [src/lib/sales-service.ts](file:///d:/piyush%20workspace/src/lib/sales-service.ts) | Integrated `PricingEngine` into `calculateLineTotal` and `recordSale`, populating line pricing snapshots for atomic submission and offline queue sync. |
| **POS Billing UI** | [src/components/dashboard/BillingModal.tsx](file:///d:/piyush%20workspace/src/components/dashboard/BillingModal.tsx) | Added visual tier/promo badges, savings indicators, line item override accordions with reason tracking, and discount validation. |
| **Localization (EN)** | [src/locales/en.ts](file:///d:/piyush%20workspace/src/locales/en.ts) | 14 pricing localization strings for badges, overrides, savings, and errors. |
| **Localization (HI)** | [src/locales/hi.ts](file:///d:/piyush%20workspace/src/locales/hi.ts) | Hindi translations for all pricing badges, discount messages, and override prompts. |
| **Automated Tests** | [tests/inventory/phase4-tiered-pricing.test.mjs](file:///d:/piyush%20workspace/tests/inventory/phase4-tiered-pricing.test.mjs) | 15 comprehensive unit and PGlite database tests covering all Phase 4 scenarios. |

---

## 3. Database Schema & Migration Architecture

### 3.1 `public.product_price_tiers`
Stores configurable price tiers and promotional rates for items:
- `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
- `store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE`
- `inventory_item_id UUID NOT NULL REFERENCES inventory(id) ON DELETE CASCADE`
- `unit TEXT NOT NULL` — The exact sale unit this tier applies to (e.g. `kg`, `g`, `pack`).
- `min_quantity NUMERIC(18,3) NOT NULL CHECK (min_quantity > 0)` — Minimum quantity threshold to qualify for this tier.
- `price NUMERIC(12,2) NOT NULL CHECK (price >= 0)` — Unit price applied when threshold is met.
- `tier_type TEXT NOT NULL CHECK (tier_type IN ('bulk', 'wholesale', 'promotional', 'clearance'))`
- `name TEXT NOT NULL` — Human-readable label (e.g. "Festive Offer", "5kg Bulk Discount").
- `starts_at TIMESTAMPTZ` / `ends_at TIMESTAMPTZ` — Optional time boundaries for temporary promotions.
- `is_active BOOLEAN NOT NULL DEFAULT true`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`

### 3.2 `public.store_pricing_policies`
Configures store-level guardrails preventing accidental or unauthorized loss:
- `store_id UUID PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE`
- `max_manual_discount_percent NUMERIC(5,2) NOT NULL DEFAULT 20.00` — Maximum percentage discount a cashier can apply.
- `enforce_cost_price_floor BOOLEAN NOT NULL DEFAULT true` — Prohibits selling below item cost price.
- `min_margin_percent NUMERIC(5,2) NOT NULL DEFAULT 0.00` — Minimum acceptable gross profit margin.
- `allow_cashier_override BOOLEAN NOT NULL DEFAULT false` — Requires manager authorization if false.
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`

### 3.3 Extension of `public.sale_items`
Every line item in a sale permanently captures its pricing provenance:
- `applied_price_type TEXT NOT NULL DEFAULT 'base' CHECK (applied_price_type IN ('base', 'tiered', 'promotional', 'manual_override'))`
- `price_tier_id UUID REFERENCES product_price_tiers(id) ON DELETE SET NULL`
- `original_price NUMERIC(12,2)` — The price before manual override was applied.
- `override_reason TEXT` — Mandatory shopkeeper reason if overridden.
- `override_by TEXT` — Cashier or manager username/ID authorizing the override.
- `margin_percent NUMERIC(7,2)` — Gross profit margin percentage snapshot at transaction time.

### 3.4 Security & Immutability Enforcement
1. **Multi-Tenant RLS:** Both `product_price_tiers` and `store_pricing_policies` enforce store isolation matching `auth.uid() = store.user_id`.
2. **Cross-Store Consistency (`trg_sale_items_store_consistency`):** Trigger verifies that referenced `price_tier_id` belongs to the exact same `store_id` as the sale.
3. **Snapshot Immutability (`trg_sale_items_immutable_snapshot`):** Rejects any post-commit `UPDATE` to pricing snapshot fields with error code `23514`.
4. **Atomic Sale Procedure (`post_sale_atomic`):** Enhanced with server-side policy validation:
   - Checks if manual discount exceeds `store_pricing_policies.max_manual_discount_percent`.
   - Checks if applied price violates `enforce_cost_price_floor` against item `cost_price`.
   - Validates manager credentials if `allow_cashier_override` is disabled.

---

## 4. Pricing Precedence Model

The deterministic pricing precedence hierarchy is designed as follows:

```
[Incoming Sale Line: Product + Quantity + Sale Unit]
                       │
        ┌──────────────┴──────────────┐
        ▼                             ▼
[Manual Override?]             [No Manual Override]
        │                             │
   Validate against                   ├─────────────────────────┐
   Store Policies & Auth              ▼                         ▼
   (Max Discount, Cost Floor)   [Promotions Active]     [Quantity Tiers]
        │                       (Within time window)     (min_quantity <= qty)
        ▼                             │                         │
[Applied: manual_override]            └────────────┬────────────┘
                                                   ▼
                                        [Evaluate Best Deal]
                                     Min(Promo, Tiered, Base)
                                                   │
                                                   ▼
                                      [Applied: promo / tiered]
                                                   │
                                                   ▼ (If no tiers qualify)
                                      [Applied: base selling_price]
```

### Precedence Rules & Nuances:
1. **Exact Unit Matching:** A tier configured for `kg` applies strictly when the customer buys in `kg`. Cross-unit conversions do not blindly inherit foreign-unit tiers.
2. **Time Window Matching:** Promotional tiers only activate when `now() >= starts_at` and `now() <= ends_at`. Expired or future promotions are automatically ignored.
3. **Customer Best-Deal Guarantee:** If both a bulk tier and a promotion match, or if a promotion is cheaper than the bulk tier, the system deterministically picks the lowest unit price for the customer.
4. **Zero-Tier Fallback:** Products without configured tiers continue to use `selling_price` with `applied_price_type = 'base'`, providing 100% backward compatibility.
5. **Integer-Paise Precision:** All discounts, margin calculations, and line totals operate using integer-paise arithmetic (`Math.round(val * 100)`), preventing IEEE-754 floating point drift (e.g., `0.1 + 0.2 !== 0.3`).

---

## 5. Verification & Test Results

The test suite was run against local Node.js and embedded PGlite PostgreSQL instances.

### 5.1 Phase 4 Pricing Engine Test Suite (`tests/inventory/phase4-tiered-pricing.test.mjs`)

| # | Test Scenario | Expected Outcome | Result |
|---|---|---|---|
| 1 | Baseline Product Pricing (No Tiers) | Default selling_price applied; `applied_price_type = 'base'` | **PASS** |
| 2 | Tier Boundary Conditions | Below min_qty applies base; at/above min_qty applies tiered price | **PASS** |
| 3 | Multiple Sale Units with Tiers | 1 pack = Rs 200; 5 packs = Rs 180/pack bulk tier | **PASS** |
| 4 | Promotional Pricing & Time Windows | Active promotion applies Rs 85; expired promotion ignored (Rs 100 base) | **PASS** |
| 5 | Promo vs Bulk Tier Precedence | Evaluates both; deterministically awards customer the best deal (Rs 80) | **PASS** |
| 6 | Fractional Sale Quantities | 2.500 kg qualifies for 2.000 kg tier (Rs 45/kg -> Rs 112.50 total) | **PASS** |
| 7 | Store Policy: Discount Ceiling | Discounts over max threshold rejected with descriptive validation error | **PASS** |
| 8 | Store Policy: Cost Price Floor | Selling below item cost_price rejected when cost floor is enabled | **PASS** |
| 9 | Manual Override Tracking | Line records `original_price`, `override_reason`, and `override_by` | **PASS** |
| 10 | Immutable Pricing Snapshots | Direct DB update to `applied_price_type` after sale rejected with `23514` | **PASS** |
| 11 | Profit Margin Calculation | Accurately calculates gross margin snapshot % based on item cost_price | **PASS** |
| 12 | Atomic POS Billing Integration | `post_sale_atomic` commits stock deduction and pricing snapshots in one tx | **PASS** |
| 13 | Cross-Store Tier Tampering | Sale item cannot reference a tier belonging to another store (FK/trigger) | **PASS** |
| 14 | Offline Replay Compatibility | Offline sync queue faithfully preserves all pricing snapshot fields | **PASS** |
| 15 | English & Hindi Locales | Localization keys verified in `en.ts` and `hi.ts` for all pricing labels | **PASS** |

### 5.2 Overall Test Suite & Build Status

```
> node --experimental-strip-types --test tests/inventory/*.test.mjs
✔ tests/inventory/phase1-unit-aware.test.mjs (12 tests)
✔ tests/inventory/phase1.1-architecture-verification.test.mjs (14 tests)
✔ tests/inventory/phase2-procurement-grn.test.mjs (19 tests)
✔ tests/inventory/phase3-pos-billing.test.mjs (20 tests)
✔ tests/inventory/phase4-tiered-pricing.test.mjs (15 tests)
ℹ tests 80
ℹ suites 0
ℹ pass 80
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
Total Duration: 4.84s

> npm run test:voice
✔ Spoken quantity parsing (13 tests)
ℹ pass 13
ℹ fail 0

> npx tsc --noEmit
Exit code: 0 (No TypeScript errors)

> npm run build
✓ Compiled successfully
✓ Generating static pages (22/22)
✓ Finalizing page optimization
Exit code: 0
```

---

## 6. Backward Compatibility & Data Preservation

1. **Existing Inventory Records:** Untouched. Any item without rows in `product_price_tiers` operates identically to Phase 3, pricing sales at `inventory.selling_price`.
2. **Historical Sales:** Historical sales created before Phase 4 receive default `applied_price_type = 'base'`, preserving audit trails without altering past totals or margins.
3. **Storage Engine Resilience:** Offline queue and local storage operations safely degrade when tiers are unavailable, falling back to base product pricing without blocking the checkout counter.

---

## 7. Known Limitations & Unresolved Risks

1. **Customer-Tiered Pricing (B2B vs B2C):** Phase 4 tiers apply to all sales meeting quantity/time conditions. Customer-specific price lists (e.g. VIP account rates, wholesale buyer accounts) are scheduled for future extensions.
2. **Multi-Currency / Tax-Exclusive Tiers:** All prices assume the store's single domestic currency (INR) and tax-inclusive retail pricing.
3. **Compound Promotions (e.g., Buy 2 Get 1 Free):** Promotional pricing currently applies as a discounted unit rate (`price` per unit) rather than cross-product bundle mechanics.

---

## 8. Confirmation of Migration Safety

> [!IMPORTANT]
> **No migrations have been applied to the hosted Supabase production database.**  
> The migration script [supabase/migrations/20261120_tiered_pricing_engine.sql](file:///d:/piyush%20workspace/supabase/migrations/20261120_tiered_pricing_engine.sql) has been created and validated exclusively against local embedded test databases. Phase 5 work has not commenced.
