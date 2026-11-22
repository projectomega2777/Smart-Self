/**
 * Pure pricing helpers shared by the WhatsApp deal builder and automated
 * tests. Keeping this logic outside React makes the financial behaviour
 * deterministic and auditable.
 */

export interface DealTotals {
  originalTotal: number;
  dealTotal: number;
  savings: number;
}

export interface DealPricingItem {
  selling_price: number;
}

function clampDiscount(discountPercent: number): number {
  if (!Number.isFinite(discountPercent)) return 0;
  return Math.min(100, Math.max(0, discountPercent));
}

function safePrice(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, value);
}

/**
 * Deal price for one line.
 *
 * The old implementation forced a minimum of ₹1 even for zero-priced items.
 * A zero/unknown selling price now stays at zero instead of inventing value.
 * Prices are rounded to the nearest rupee, matching the shop's cash pricing.
 */
export function calculateDealPrice(
  sellingPrice: number,
  discountPercent: number
): number {
  const price = safePrice(sellingPrice);
  if (price <= 0) return 0;
  const discount = clampDiscount(discountPercent);
  return Math.max(1, Math.round(price * (1 - discount / 100)));
}

export function calculateDealTotals(
  items: DealPricingItem[],
  discountPercent: number
): DealTotals {
  const originalTotal = items.reduce(
    (total, item) => total + safePrice(item.selling_price),
    0
  );
  const dealTotal = items.reduce(
    (total, item) =>
      total + calculateDealPrice(item.selling_price, discountPercent),
    0
  );

  return {
    originalTotal,
    dealTotal,
    savings: Math.max(0, originalTotal - dealTotal),
  };
}

export function calculateMarginPercent(
  costPrice: number,
  sellingPrice: number
): number {
  const cost = safePrice(costPrice);
  const selling = safePrice(sellingPrice);
  if (selling <= 0) return 0;
  return Math.round(((selling - cost) / selling) * 100);
}
