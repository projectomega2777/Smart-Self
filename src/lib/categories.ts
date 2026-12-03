/**
 * Single source of truth for inventory categories and units.
 *
 * Stored values stay in English so existing rows, CSV exports and database
 * records remain stable. UI labels are translated through the `categories.*`
 * and `units.*` namespaces in the locale dictionaries.
 */

export const CATEGORIES = [
  'All',
  'Dairy & Bakery',
  'Snacks & Instant',
  'Oils & Ghee',
  'Grains & Flour',
  'Spices & Staples',
  'Cleaning & Household',
  'Personal Care',
  'Other',
] as const;

export type Category = (typeof CATEGORIES)[number];

export const UNIT_OPTIONS = [
  'pack',
  'pcs',
  'kg',
  'g',
  'L',
  'ml',
  'cup',
  'box',
  'bag',
  'pouch',
  'bottle',
] as const;

export type UnitOption = (typeof UNIT_OPTIONS)[number];

/**
 * Unit labels that may appear in older rows, OCR output, voice transcripts or
 * QR payloads. Aliases only translate *labels*; they never imply a conversion
 * factor. For example `dozen` is deliberately not an alias because mapping it
 * to `pcs` would silently change a count.
 */
const UNIT_ALIASES: Record<string, UnitOption> = {
  pc: 'pcs',
  piece: 'pcs',
  pieces: 'pcs',
  packet: 'pack',
  packets: 'pack',
  packs: 'pack',
  box: 'box',
  boxes: 'box',
  bag: 'bag',
  bags: 'bag',
  pouch: 'pouch',
  pouches: 'pouch',
  bottle: 'bottle',
  bottles: 'bottle',
  cup: 'cup',
  cups: 'cup',
  gm: 'g',
  gms: 'g',
  gram: 'g',
  grams: 'g',
  kgs: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  litre: 'L',
  litres: 'L',
  liter: 'L',
  liters: 'L',
  ltr: 'L',
  ltrs: 'L',
  ml: 'ml',
  milliliter: 'ml',
  millilitre: 'ml',
  milliliters: 'ml',
  millilitres: 'ml',
};

/**
 * Thrown when a non-empty unit value is not a supported unit. Persistence
 * paths use the strict `normalizeUnit`/`requireUnit` helpers so an unknown
 * label can never silently become `pcs`.
 */
export class InvalidUnitError extends Error {
  readonly value: string;
  readonly field: string;

  constructor(value: string, field = 'unit') {
    super(
      `Invalid ${field} "${value}". Expected one of: ${UNIT_OPTIONS.join(', ')}`
    );
    this.name = 'InvalidUnitError';
    this.value = value;
    this.field = field;
  }
}

const CATEGORY_KEYS: Record<string, string> = {
  All: 'categories.all',
  'Dairy & Bakery': 'categories.dairyBakery',
  'Snacks & Instant': 'categories.snacksInstant',
  'Oils & Ghee': 'categories.oilsGhee',
  'Grains & Flour': 'categories.grainsFlour',
  'Spices & Staples': 'categories.spicesStaples',
  'Cleaning & Household': 'categories.cleaningHousehold',
  'Personal Care': 'categories.personalCare',
  Other: 'categories.other',
};

const UNIT_KEYS: Record<string, string> = {
  pack: 'units.pack',
  pcs: 'units.pcs',
  kg: 'units.kg',
  g: 'units.g',
  L: 'units.L',
  ml: 'units.ml',
  cup: 'units.cup',
  box: 'units.box',
  bag: 'units.bag',
  pouch: 'units.pouch',
  bottle: 'units.bottle',
};

/**
 * Aliases seen in bundled reference data, OCR output and older records.
 * Values are normalized to a real category from CATEGORIES.
 */
const CATEGORY_ALIASES: Record<string, Category> = {
  dairy: 'Dairy & Bakery',
  bakery: 'Dairy & Bakery',
  'dairy and bakery': 'Dairy & Bakery',
  'packaged foods': 'Snacks & Instant',
  'packaged food': 'Snacks & Instant',
  'snacks & beverages': 'Snacks & Instant',
  'snacks and beverages': 'Snacks & Instant',
  beverages: 'Snacks & Instant',
  snacks: 'Snacks & Instant',
  'snacks & instant': 'Snacks & Instant',
  'oil & ghee': 'Oils & Ghee',
  'oils & ghee': 'Oils & Ghee',
  oils: 'Oils & Ghee',
  ghee: 'Oils & Ghee',
  'grains & flour': 'Grains & Flour',
  'grains & pulses': 'Grains & Flour',
  'flour & grains': 'Grains & Flour',
  grains: 'Grains & Flour',
  'spices & staples': 'Spices & Staples',
  'staples & grains': 'Spices & Staples',
  staples: 'Spices & Staples',
  spices: 'Spices & Staples',
  'cleaning & household': 'Cleaning & Household',
  household: 'Cleaning & Household',
  cleaning: 'Cleaning & Household',
  'personal care': 'Personal Care',
  'personal & household care': 'Personal Care',
  general: 'Other',
  misc: 'Other',
  miscellaneous: 'Other',
  other: 'Other',
};

function normalizeLookupKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Convert any category label (including legacy or bundled-catalogue labels)
 * into a category that exists in CATEGORIES.
 */
export function normalizeCategory(value?: string | null): string {
  if (!value) return 'Other';
  const trimmed = value.trim();
  if (!trimmed) return 'Other';

  const exact = CATEGORIES.find((category) => category === trimmed);
  if (exact) return exact;

  const key = normalizeLookupKey(trimmed);
  const alias = CATEGORY_ALIASES[key];
  if (alias) return alias;

  // Lightweight keyword fallback for unexpected OCR labels.
  if (key.includes('dairy') || key.includes('bakery') || key.includes('milk')) {
    return 'Dairy & Bakery';
  }
  if (key.includes('oil') || key.includes('ghee')) return 'Oils & Ghee';
  if (key.includes('grain') || key.includes('flour') || key.includes('atta')) {
    return 'Grains & Flour';
  }
  if (
    key.includes('snack') ||
    key.includes('beverage') ||
    key.includes('packaged')
  ) {
    return 'Snacks & Instant';
  }
  if (key.includes('spice') || key.includes('staple') || key.includes('salt')) {
    return 'Spices & Staples';
  }
  if (key.includes('clean') || key.includes('household')) {
    return 'Cleaning & Household';
  }
  if (key.includes('personal') || key.includes('care')) return 'Personal Care';

  return 'Other';
}

export function categoryTranslationKey(category?: string | null): string {
  return CATEGORY_KEYS[normalizeCategory(category)] ?? 'categories.other';
}

export function isUnitOption(value: unknown): value is UnitOption {
  return (
    typeof value === 'string' &&
    (UNIT_OPTIONS as readonly string[]).includes(value)
  );
}

/**
 * Resolve a unit label to its canonical code, or `null` when it is unknown.
 * This is the non-throwing primitive used by read-only/display paths.
 */
export function canonicalUnit(value?: string | null): UnitOption | null {
  const trimmed = (value || '').trim();
  if (!trimmed) return null;

  const direct = UNIT_OPTIONS.find(
    (unit) => unit.toLowerCase() === trimmed.toLowerCase()
  );
  if (direct) return direct;

  return UNIT_ALIASES[trimmed.toLowerCase()] ?? null;
}

/**
 * Strict normalization for persistence and transaction boundaries.
 *
 * - Recognized labels and aliases return the canonical unit.
 * - An empty/missing value keeps the legacy default (`pcs`).
 * - A non-empty unknown value throws `InvalidUnitError` instead of silently
 *   turning into `pcs`.
 */
export function normalizeUnit(
  value?: string | null,
  fallback: UnitOption = 'pcs'
): UnitOption {
  const canonical = canonicalUnit(value);
  if (canonical) return canonical;

  if (!value || !value.trim()) return fallback;

  throw new InvalidUnitError(value);
}

/**
 * Explicitly tolerant normalization for legacy read/display paths where a
 * malformed value must not crash the UI. New writes must use `normalizeUnit`
 * or `requireUnit` instead.
 */
export function normalizeUnitSafe(
  value?: string | null,
  fallback: UnitOption = 'pcs'
): UnitOption {
  return canonicalUnit(value) ?? fallback;
}

/**
 * Require a valid unit. `field` only improves the error message.
 */
export function requireUnit(
  value?: string | null,
  field = 'unit'
): UnitOption {
  const canonical = canonicalUnit(value);
  if (canonical) return canonical;
  if (!value || !value.trim()) return 'pcs';
  throw new InvalidUnitError(value, field);
}

export function unitTranslationKey(unit?: string | null): string {
  const canonical = canonicalUnit(unit) ?? 'pcs';
  return UNIT_KEYS[canonical] ?? 'units.pcs';
}
