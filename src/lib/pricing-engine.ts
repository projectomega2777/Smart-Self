/**
 * Pricing Engine (Phase 4: Price Lists & Multi-Unit Tiered Pricing)
 *
 * Implements a pure, deterministic financial pricing engine supporting:
 *   - Base product prices with backward compatibility
 *   - Volume / quantity price tiers per sale unit
 *   - Time-bounded promotional pricing campaigns
 *   - Precedence hierarchy (Promotional > Tiered > Base, with best-customer deal guarantee)
 *   - Store policy guardrails (max discount limits, cost price floors)
 *   - Controlled manual price overrides with role authorization checks
 *   - Exact integer paise arithmetic preventing float precision drift
 */

import type {
  InventoryItem,
  ProductPriceTier,
  StorePricingPolicy,
  AppliedPriceType,
} from './types.ts';
import {
  assertConvertible,
  convert,
  fromBase,
  resolveItemUnits,
  resolveUnit,
  toBase,
  type BaseUnit,
} from './units.ts';

export interface ManualOverrideInput {
  unitPrice?: number;
  discount?: number;
  reason?: string;
  userId?: string;
}

export interface PricingEvaluationOptions {
  tiers?: ProductPriceTier[];
  policy?: StorePricingPolicy;
  manualOverride?: ManualOverrideInput;
  userRole?: string; // 'owner' | 'manager' | 'cashier'
  now?: Date | string | number;
  discount?: number;
}

export interface PricingLineResult {
  unitPrice: number;
  originalPrice: number;
  discount: number;
  total: number;
  effectiveSaleQty: number;
  savings: number;
  appliedPriceType: AppliedPriceType;
  priceTierId: string | null;
  tierName?: string;
  overrideReason?: string | null;
  overrideBy?: string | null;
  marginPercent: number;
  // Unit conversion snapshot fields
  quantityBase: number;
  stockDelta: number;
  unitFactor: number;
  baseUnit: BaseUnit;
  stockUnit: string;
  stockUnitFactor: number;
  saleUnit: string;
  saleUnitFactor: number;
}

export const DEFAULT_STORE_POLICY: StorePricingPolicy = {
  store_id: '',
  max_manual_discount_percent: 20.0,
  enforce_cost_price_floor: true,
  min_margin_percent: 0.0,
  allow_cashier_override: false,
};

export class PricingEngine {
  /**
   * Evaluates pricing for a line item with complete tier resolution,
   * promo precedence, store guardrail checks, and unit conversion.
   */
  static evaluateLinePrice(
    quantity: number,
    unit: string,
    item: InventoryItem,
    options: PricingEvaluationOptions = {}
  ): PricingLineResult {
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error(`Quantity must be a positive number (received ${quantity})`);
    }

    const { stock, sale } = resolveItemUnits(item);
    const context = {
      packSizeBase: item.pack_size_base,
      baseUnit: item.base_unit,
    };

    const inputResolution = resolveUnit(unit, context);
    assertConvertible(inputResolution, stock);

    // 1. Calculate canonical base quantity & stock delta
    const quantityBase = toBase(quantity, unit, context, { decimals: 3 });
    const stockDelta = fromBase(quantityBase, stock.unit, context, { decimals: 3 });

    // 2. Base pricing per configured sale unit
    const baseSellingPrice = Number(item.selling_price) || 0;
    const costPrice = Number(item.cost_price) || 0;
    const policy = options.policy || DEFAULT_STORE_POLICY;
    const userRole = (options.userRole || 'cashier').toLowerCase();
    const isPrivileged = userRole === 'owner' || userRole === 'manager';

    // Effective quantity in sale units (for base pricing calculation)
    let effectiveSaleQty = quantity;
    if (unit !== sale.unit) {
      effectiveSaleQty = convert(quantity, unit, sale.unit, context, {
        decimals: 6,
        strict: false,
      });
    }

    // Baseline unit price for the requested unit
    // If selling in the exact sale unit, it's baseSellingPrice.
    // If selling in a convertible unit (e.g. g where sale is kg), unit price scales by factor.
    const baselineUnitPrice =
      unit === sale.unit
        ? baseSellingPrice
        : Math.round(
            (baseSellingPrice * (inputResolution.factorToBase / sale.factorToBase)) * 100
          ) / 100;

    const currentTime = options.now ? new Date(options.now).getTime() : Date.now();
    const tiers = options.tiers || [];

    // 3. Find eligible active price tiers for this product and unit
    const eligibleTiers = tiers.filter((tier) => {
      if (tier.inventory_item_id !== item.id) return false;
      if (tier.is_active === false) return false;
      if (tier.unit !== unit) return false;
      if (quantity < tier.min_quantity) return false;

      // Time validity check
      if (tier.starts_at && new Date(tier.starts_at).getTime() > currentTime) {
        return false;
      }
      if (tier.ends_at && new Date(tier.ends_at).getTime() < currentTime) {
        return false;
      }
      return true;
    });

    // 4. Precedence Resolution
    // Separate into promotional tiers vs standard volume tiers
    const promos = eligibleTiers.filter((t) => t.tier_type === 'promo');
    const volumeTiers = eligibleTiers.filter(
      (t) => t.tier_type === 'tier' || t.tier_type === 'wholesale'
    );

    // Best promo: highest min_quantity, tie-break lowest price
    let bestPromo: ProductPriceTier | undefined;
    if (promos.length > 0) {
      bestPromo = promos.reduce((best, cur) => {
        if (!best) return cur;
        if (cur.min_quantity > best.min_quantity) return cur;
        if (cur.min_quantity === best.min_quantity && cur.price < best.price) return cur;
        return best;
      }, promos[0]);
    }

    // Best volume tier: highest min_quantity, tie-break lowest price
    let bestVolumeTier: ProductPriceTier | undefined;
    if (volumeTiers.length > 0) {
      bestVolumeTier = volumeTiers.reduce((best, cur) => {
        if (!best) return cur;
        if (cur.min_quantity > best.min_quantity) return cur;
        if (cur.min_quantity === best.min_quantity && cur.price < best.price) return cur;
        return best;
      }, volumeTiers[0]);
    }

    // Determine applied pricing rule
    let appliedUnitPrice = baselineUnitPrice;
    let appliedPriceType: AppliedPriceType = 'base';
    let appliedTier: ProductPriceTier | null = null;

    if (bestPromo && bestVolumeTier) {
      // Both promo and volume tier qualify: customer receives best (lowest) price
      if (bestPromo.price <= bestVolumeTier.price) {
        appliedUnitPrice = bestPromo.price;
        appliedPriceType = 'promo';
        appliedTier = bestPromo;
      } else {
        appliedUnitPrice = bestVolumeTier.price;
        appliedPriceType = 'tier';
        appliedTier = bestVolumeTier;
      }
    } else if (bestPromo) {
      appliedUnitPrice = bestPromo.price;
      appliedPriceType = 'promo';
      appliedTier = bestPromo;
    } else if (bestVolumeTier) {
      appliedUnitPrice = bestVolumeTier.price;
      appliedPriceType = 'tier';
      appliedTier = bestVolumeTier;
    }

    // 5. Handle Controlled Manual Price Override
    let overrideReason: string | null = null;
    let overrideBy: string | null = null;

    if (options.manualOverride) {
      const mo = options.manualOverride;
      if (mo.unitPrice !== undefined) {
        if (!Number.isFinite(mo.unitPrice) || mo.unitPrice < 0) {
          throw new Error(`Manual unit price must be a non-negative number`);
        }

        const trimmedReason = mo.reason?.trim();
        if (!trimmedReason || trimmedReason.length < 5) {
          throw new Error('Manual price override requires a valid reason (minimum 5 characters)');
        }

        appliedUnitPrice = Math.round(mo.unitPrice * 100) / 100;
        appliedPriceType = 'manual_override';
        appliedTier = null;
        overrideReason = trimmedReason;
        overrideBy = mo.userId || null;
      }
    }

    // 6. Calculate Line Total with Exact Integer Paise Arithmetic
    // Note: When tier price is defined, it is already the price per input unit (e.g. ₹75/kg or ₹380/pack)
    // If base price was scaled, effectiveSaleQty * baseSellingPrice == quantity * baselineUnitPrice
    const isDirectUnitTier = appliedTier !== null || appliedPriceType === 'manual_override';
    const rawTotal = isDirectUnitTier
      ? Math.round(quantity * appliedUnitPrice * 100) / 100
      : Math.round(effectiveSaleQty * baseSellingPrice * 100) / 100;

    const lineDiscount = Math.max(
      0,
      Math.round(((options.discount || options.manualOverride?.discount || 0)) * 100) / 100
    );
    const finalTotal = Math.max(0, Math.round((rawTotal - lineDiscount) * 100) / 100);

    // Compute original baseline total (without discounts/tiers)
    const originalTotal = Math.round(effectiveSaleQty * baseSellingPrice * 100) / 100;
    const savings = Math.max(0, Math.round((originalTotal - finalTotal) * 100) / 100);

    // 7. Realized Unit Price, Cost Floor, and Margin Integrity Across ALL Paths
    const realizedUnitPrice = quantity > 0 ? Math.round((finalTotal / quantity) * 100) / 100 : 0;
    const costPriceInUnit = Math.round((costPrice * (inputResolution.factorToBase / stock.factorToBase)) * 100) / 100;

    const marginPercent =
      realizedUnitPrice > 0
        ? Math.round((((realizedUnitPrice - costPriceInUnit) / realizedUnitPrice) * 10000)) / 100
        : 0;

    const effectiveDiscountPercent =
      baselineUnitPrice > 0
        ? Math.round((((baselineUnitPrice - realizedUnitPrice) / baselineUnitPrice) * 10000)) / 100
        : 0;

    // Guardrail validations for unprivileged cashiers
    if (!isPrivileged) {
      // 7.0 Cashier manual override permission check (fail closed if policy is missing or disabled)
      if (appliedPriceType === 'manual_override' && (!options.policy || options.policy.allow_cashier_override === false)) {
        throw new Error(
          'Cashiers are not permitted to manually override prices without manager authorization'
        );
      }

      // 7.1 Discount ceiling validation
      if (policy.max_manual_discount_percent > 0 && effectiveDiscountPercent > policy.max_manual_discount_percent) {
        if (appliedPriceType === 'manual_override' && lineDiscount === 0) {
          throw new Error(
            `Manual discount (${effectiveDiscountPercent}%) exceeds permitted store limit (${policy.max_manual_discount_percent}%) without manager authorization`
          );
        } else {
          throw new Error(
            `Total effective discount (${effectiveDiscountPercent}%) exceeds permitted store limit (${policy.max_manual_discount_percent}%) without manager authorization`
          );
        }
      }

      // 7.2 Cost price floor validation
      if (policy.enforce_cost_price_floor && realizedUnitPrice < costPriceInUnit) {
        if (appliedPriceType === 'manual_override' && lineDiscount === 0) {
          throw new Error(
            `Selling price (₹${appliedUnitPrice}) cannot be below cost price (₹${costPriceInUnit}) without manager authorization`
          );
        } else {
          throw new Error(
            `Realized selling price (₹${realizedUnitPrice}) after discounts is below cost price (₹${costPriceInUnit}) without manager authorization`
          );
        }
      }

      // 7.3 Minimum margin percentage validation
      if (policy.min_margin_percent > 0 && marginPercent < policy.min_margin_percent) {
        throw new Error(
          `Margin (${marginPercent}%) after discounts is below store minimum (${policy.min_margin_percent}%) without manager authorization`
        );
      }
    }

    return {
      unitPrice: appliedUnitPrice,
      originalPrice: baselineUnitPrice,
      discount: lineDiscount,
      total: finalTotal,
      effectiveSaleQty,
      savings,
      appliedPriceType,
      priceTierId: appliedTier ? appliedTier.id : null,
      tierName: appliedTier?.name,
      overrideReason,
      overrideBy,
      marginPercent,
      // Unit conversion snapshot
      quantityBase,
      stockDelta,
      unitFactor: inputResolution.factorToBase,
      baseUnit: inputResolution.baseUnit,
      stockUnit: stock.unit,
      stockUnitFactor: stock.factorToBase,
      saleUnit: sale.unit,
      saleUnitFactor: sale.factorToBase,
    };
  }
}
