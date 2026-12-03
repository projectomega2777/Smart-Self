import type { InventoryItem } from './types.ts';

export function detectBarcodeSymbology(code: string): string {
  if (!code) return 'UNKNOWN';
  if (/^890\d{10}$/.test(code) || /^\d{13}$/.test(code)) return 'EAN-13';
  if (/^\d{8}$/.test(code)) return 'EAN-8';
  if (/^\d{12}$/.test(code)) return 'UPC-A';
  if (/^\d{6}$/.test(code)) return 'UPC-E';
  if (/^[A-Za-z0-9\-_]+$/.test(code)) return 'CODE-128';
  return 'UNKNOWN';
}

export type DecodedScanResult = {
  kind:
    | 'inventory_match'
    | 'catalog_match'
    | 'unknown_barcode'
    | 'url_qr'
    | 'text_qr'
    | 'upi_qr'
    | 'ocr_extracted'
    | 'json_qr';
  rawCode: string;
  symbology?: string;
  format?: string;
  requiresManualVerification?: boolean;
  note?: string;
  noteKey?: string;
  noteParams?: Record<string, string | number>;
  inventoryItem?: InventoryItem;
  upi?: {
    pa: string;
    pn?: string;
    am?: string;
  };
  item?: {
    name: string;
    category: string;
    selling_price: number;
    cost_price: number;
    current_stock: number;
    unit: string;
    expiry_date: string;
    batch_number: string;
    isVerifiedCatalog?: boolean;
    dataSource?: 'bundled_catalog' | 'parsed_payload' | 'userEntered';
    priceSource?: 'suggested' | 'user' | 'verified' | 'payload';
  };
};

export const bundledFmcgReference: Record<string, {
  name: string;
  category: string;
  suggested_price: number;
  cost: number;
  unit: string;
  expiry_date?: string;
  batch_number?: string;
}> = {
  // Bundled FMCG reference - SUGGESTIONS ONLY, not verified product data
  '8901030382345': {
    name: 'Tata Salt (Iodized)',
    category: 'Staples & Grains',
    suggested_price: 28,
    cost: 24,
    unit: 'kg',
  },
  '8901063012110': {
    name: 'Parle-G Glucose Biscuits',
    category: 'Packaged Foods',
    suggested_price: 10,
    cost: 8.5,
    unit: 'pack',
  },
  '8901030383120': {
    name: 'Maggi 2-Minute Masala Noodles',
    category: 'Packaged Foods',
    suggested_price: 14,
    cost: 12,
    unit: 'pack',
  },
  '8901262010106': {
    name: 'Amul Butter Pasteurised',
    category: 'Dairy & Bakery',
    suggested_price: 58,
    cost: 52,
    unit: 'pack',
  },
};

export function analyzeDecodedCode(
  decodedText: string,
  existingItems: InventoryItem[] = []
): DecodedScanResult {
  const code = decodedText.trim();

  if (!code) {
    return {
      kind: 'text_qr',
      rawCode: '',
      symbology: 'UNKNOWN',
      note: 'Empty code received',
    };
  }

  // 1. UPI QR Code
  if (code.startsWith('upi://pay')) {
    try {
      const url = new URL(code);
      const pa = url.searchParams.get('pa') || '';
      const pn = url.searchParams.get('pn') || 'Merchant';
      const am = url.searchParams.get('am') || '';
      return {
        kind: 'upi_qr',
        rawCode: code,
        symbology: 'QR',
        upi: { pa, pn, am },
        note: `UPI QR detected for ${pn} (${pa})`,
      };
    } catch {
      const paMatch = code.match(/[?&]pa=([^&]+)/i);
      const pnMatch = code.match(/[?&]pn=([^&]+)/i);
      const amMatch = code.match(/[?&]am=([^&]+)/i);
      return {
        kind: 'upi_qr',
        rawCode: code,
        symbology: 'QR',
        upi: {
          pa: paMatch ? decodeURIComponent(paMatch[1]) : '',
          pn: pnMatch ? decodeURIComponent(pnMatch[1]) : 'Merchant',
          am: amMatch ? decodeURIComponent(amMatch[1]) : '',
        },
        note: 'UPI Payment QR detected',
      };
    }
  }

  // 2. Web URL QR Code
  if (code.startsWith('http://') || code.startsWith('https://')) {
    return {
      kind: 'url_qr',
      rawCode: code,
      symbology: 'QR',
      note: `Web URL QR detected: ${code}`,
    };
  }

  // 3. JSON QR payload
  if (code.startsWith('{') && code.endsWith('}')) {
    try {
      const parsed = JSON.parse(code);
      const name = parsed.name || parsed.title || parsed.item_name || 'Scanned QR Item';
      const mrp = Number(parsed.mrp || parsed.selling_price || parsed.price || 0);
      const cost_price = Number(
        parsed.cost_price || (mrp > 0 ? Math.round(mrp * 0.85) : 0)
      );
      const category = parsed.category || 'General Kirana';
      const unit = parsed.unit || 'pack';
      const expiry_date = parsed.expiry_date || parsed.expiry || '';
      const batch_number = parsed.batch_number || parsed.batch || '';
      const current_stock = Number(parsed.current_stock || parsed.stock || parsed.quantity || 1);

      return {
        kind: 'json_qr',
        rawCode: code,
        symbology: 'QR',
        item: {
          name,
          category,
          selling_price: mrp,
          cost_price,
          current_stock: current_stock > 0 ? current_stock : 1,
          unit,
          expiry_date,
          batch_number,
          dataSource: 'parsed_payload',
          priceSource: 'payload',
        },
        note: 'Complete Kirana QR payload parsed',
      };
    } catch {
      // Malformed JSON falls through to text_qr
      return {
        kind: 'text_qr',
        rawCode: code,
        symbology: 'QR',
        note: `Scanned text: ${code}`,
      };
    }
  }

  // 4. Check existing inventory first (verified store data)
  const existingItem = existingItems.find(
    (item) =>
      (item.barcode && item.barcode.trim() === code) ||
      (item.batch_number && item.batch_number.trim() === code)
  );

  if (existingItem) {
    return {
      kind: 'inventory_match',
      rawCode: code,
      symbology: detectBarcodeSymbology(code),
      inventoryItem: existingItem,
      note: `Found in store inventory: "${existingItem.name}"`,
    };
  }

  // 5. Check bundled FMCG reference (unverified suggestion)
  const bundled = bundledFmcgReference[code];
  if (bundled) {
    return {
      kind: 'catalog_match',
      rawCode: code,
      symbology: detectBarcodeSymbology(code),
      item: {
        name: bundled.name,
        category: bundled.category,
        selling_price: bundled.suggested_price,
        cost_price: bundled.cost,
        current_stock: 1,
        unit: bundled.unit,
        expiry_date: bundled.expiry_date || '',
        batch_number: bundled.batch_number || '',
        isVerifiedCatalog: false,
        dataSource: 'bundled_catalog',
        priceSource: 'suggested',
      },
      note: `Bundled reference suggestion for "${bundled.name}" - confirm against package before saving`,
    };
  }

  // 6. Plain text if contains spaces or alphanumeric words (e.g. Invoice #...)
  if (code.includes(' ') || (code.length > 15 && !/^\d+$/.test(code))) {
    return {
      kind: 'text_qr',
      rawCode: code,
      symbology: 'QR',
      note: `Scanned text: ${code}`,
    };
  }

  // 7. Unknown barcode - never fabricate data
  return {
    kind: 'unknown_barcode',
    rawCode: code,
    symbology: detectBarcodeSymbology(code),
    item: {
      name: '',
      category: 'General Kirana',
      selling_price: 0,
      cost_price: 0,
      current_stock: 1,
      unit: 'pack',
      expiry_date: '',
      batch_number: code,
      isVerifiedCatalog: false,
      dataSource: 'userEntered',
      priceSource: 'user',
    },
    note: `Product details are unavailable for barcode ${code}. Manual entry is required.`,
  };
}

export interface OnlineBarcodeProduct {
  name: string;
  category: string;
  unit: string;
  source: 'Open Food Facts' | 'Open Products Facts';
}

const onlineLookupCache = new Map<string, OnlineBarcodeProduct | null>();

function mapOpenFactsCategory(tags: unknown): string {
  if (!Array.isArray(tags)) return 'Other';
  const joined = tags.join(' ').toLowerCase();
  if (/(milk|dairy|butter|cheese|yogurt|curd|paneer|bread|bakery|biscuit)/.test(joined)) {
    return 'Dairy & Bakery';
  }
  if (/(beverage|drink|juice|soda|cola|tea|coffee|water)/.test(joined)) {
    return 'Beverages';
  }
  if (/(snack|chip|crisps|namkeen|chocolate|candy|sweet|cookie|noodle)/.test(joined)) {
    return 'Snacks & Biscuits';
  }
  if (/(spice|masala|condiment|sauce|ketchup|pickle|salt|sugar)/.test(joined)) {
    return 'Spices & Condiments';
  }
  if (/(rice|flour|atta|wheat|grain|pulse|dal|lentil|cereal|oats|oil|ghee)/.test(joined)) {
    return 'Staples & Grains';
  }
  if (/(soap|shampoo|toothpaste|personal|cosmetic|hygiene|cream|lotion)/.test(joined)) {
    return 'Personal Care';
  }
  if (/(detergent|cleaner|dishwash|household|cleaning)/.test(joined)) {
    return 'Cleaning & Household';
  }
  if (/(food|packaged|pasta|soup)/.test(joined)) {
    return 'Packaged Foods';
  }
  return 'Other';
}

function parseOpenFactsUnit(quantityRaw: unknown): string {
  if (typeof quantityRaw !== 'string') return 'pack';
  const q = quantityRaw.toLowerCase().trim();
  if (/\b\d+(\.\d+)?\s*(kg|kilogram)/.test(q)) return 'kg';
  if (/\b\d+(\.\d+)?\s*(g|gm|gms|gram)/.test(q)) return 'g';
  if (/\b\d+(\.\d+)?\s*(ml|millilit)/.test(q)) return 'ml';
  if (/\b\d+(\.\d+)?\s*(l|lt|ltr|liter|litre)\b/.test(q)) return 'L';
  return 'pack';
}

async function queryOpenFactsEndpoint(
  baseUrl: string,
  code: string,
  source: 'Open Food Facts' | 'Open Products Facts'
): Promise<OnlineBarcodeProduct | null> {
  if (typeof fetch !== 'function') return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(
      `${baseUrl}/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_en,brands,categories_tags,quantity`,
      { signal: controller.signal }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      status?: number;
      product?: {
        product_name?: string;
        product_name_en?: string;
        brands?: string;
        categories_tags?: string[];
        quantity?: string;
      };
    };
    if (data?.status !== 1 || !data.product) return null;

    const rawName = (data.product.product_name_en || data.product.product_name || '').trim();
    if (!rawName) return null;

    const primaryBrand = (data.product.brands || '').split(',')[0]?.trim();
    const fullName =
      primaryBrand && !rawName.toLowerCase().startsWith(primaryBrand.toLowerCase())
        ? `${primaryBrand} ${rawName}`
        : rawName;

    return {
      name: fullName,
      category: mapOpenFactsCategory(data.product.categories_tags),
      unit: parseOpenFactsUnit(data.product.quantity),
      source,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Queries real public product databases (Open Food Facts / Open Products Facts)
 * for numeric retail barcodes (EAN-13, EAN-8, UPC-A, UPC-E).
 * Never invents prices, stock counts, or expiry dates.
 */
export async function lookupBarcodeOnline(
  rawCode: string
): Promise<OnlineBarcodeProduct | null> {
  const code = rawCode.trim();
  if (!/^\d{6,14}$/.test(code)) return null;

  if (onlineLookupCache.has(code)) {
    return onlineLookupCache.get(code) ?? null;
  }

  const foodMatch = await queryOpenFactsEndpoint(
    'https://world.openfoodfacts.org',
    code,
    'Open Food Facts'
  );
  if (foodMatch) {
    onlineLookupCache.set(code, foodMatch);
    return foodMatch;
  }

  const productMatch = await queryOpenFactsEndpoint(
    'https://world.openproductsfacts.org',
    code,
    'Open Products Facts'
  );
  onlineLookupCache.set(code, productMatch);
  return productMatch;
}
