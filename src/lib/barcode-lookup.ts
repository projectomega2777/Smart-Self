import { InventoryItem } from './types';

// Common Indian FMCG Barcode Database (GS1 prefix 890)
export const COMMON_FMCG_BARCODES: Record<
  string,
  { name: string; category: string; mrp: number; cost_price: number; unit: string; shelf_days: number }
> = {
  // Staples & Cooking
  '8901030382345': { name: 'Tata Salt (Iodized)', category: 'Staples & Grains', mrp: 28, cost_price: 24, unit: 'kg', shelf_days: 365 },
  '8901499008434': { name: 'Fortune Sunlite Refined Sunflower Oil', category: 'Oil & Ghee', mrp: 145, cost_price: 132, unit: 'L', shelf_days: 180 },
  '8901030825392': { name: 'Aashirvaad Shudh Chakki Atta', category: 'Staples & Grains', mrp: 245, cost_price: 220, unit: 'kg', shelf_days: 90 },
  '8901725181222': { name: 'Madhur Pure & Hygienic Sugar', category: 'Staples & Grains', mrp: 52, cost_price: 47, unit: 'kg', shelf_days: 365 },
  '8901262010014': { name: 'Amul Pure Ghee', category: 'Oil & Ghee', mrp: 310, cost_price: 285, unit: 'pack', shelf_days: 270 },

  // Packaged Foods & Biscuits
  '8901063012110': { name: 'Parle-G Glucose Biscuits', category: 'Packaged Foods', mrp: 10, cost_price: 8.5, unit: 'pack', shelf_days: 180 },
  '8901030383120': { name: 'Maggi 2-Minute Masala Noodles', category: 'Packaged Foods', mrp: 14, cost_price: 12, unit: 'pack', shelf_days: 180 },
  '8901063141520': { name: 'Britannia Good Day Butter Cookies', category: 'Packaged Foods', mrp: 30, cost_price: 26, unit: 'pack', shelf_days: 180 },
  '8901719104046': { name: 'Haldiram Nagpur Aloo Bhujia', category: 'Snacks & Beverages', mrp: 55, cost_price: 47, unit: 'pack', shelf_days: 120 },
  '8901058852998': { name: 'Lays India\'s Magic Masala Chips', category: 'Snacks & Beverages', mrp: 20, cost_price: 17, unit: 'pack', shelf_days: 90 },

  // Dairy & Bakery
  '8901262010106': { name: 'Amul Butter Pasteurised', category: 'Dairy & Bakery', mrp: 58, cost_price: 52, unit: 'pack', shelf_days: 60 },
  '8901262010502': { name: 'Amul Taaza Toned Milk', category: 'Dairy & Bakery', mrp: 28, cost_price: 26, unit: 'pack', shelf_days: 3 },
  '8901063013308': { name: 'Britannia 100% Whole Wheat Bread', category: 'Dairy & Bakery', mrp: 50, cost_price: 44, unit: 'pack', shelf_days: 5 },

  // Personal & Household Care
  '8901030012549': { name: 'Surf Excel Easy Wash Detergent Powder', category: 'Cleaning & Household', mrp: 140, cost_price: 122, unit: 'kg', shelf_days: 730 },
  '8901030730108': { name: 'Vim Dishwash Bar', category: 'Cleaning & Household', mrp: 20, cost_price: 17, unit: 'pack', shelf_days: 730 },
  '8901123001018': { name: 'Dettol Original Bathing Soap', category: 'Personal Care', mrp: 45, cost_price: 39, unit: 'pack', shelf_days: 730 },
  '8901314010528': { name: 'Colgate Strong Teeth Toothpaste', category: 'Personal Care', mrp: 62, cost_price: 54, unit: 'pack', shelf_days: 730 },
};

export interface DecodedScanResult {
  kind: 'inventory_match' | 'catalog_match' | 'json_qr' | 'upi_qr' | 'generic';
  rawCode: string;
  format?: string;
  item?: {
    name: string;
    category: string;
    selling_price: number;
    cost_price: number;
    current_stock: number;
    unit: string;
    expiry_date: string;
    batch_number: string;
  };
  inventoryItem?: InventoryItem;
  upi?: {
    pa: string;
    pn?: string;
    am?: string;
  };
  note?: string;
}

/**
 * Compute an expiry date string YYYY-MM-DD from today + days
 */
export function getFutureDateString(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Intelligent analyzer for any decoded QR code or barcode
 */
export function analyzeDecodedCode(
  decodedText: string,
  existingInventory: InventoryItem[] = []
): DecodedScanResult {
  const trimmed = decodedText.trim();

  // 1. Check if the code is a UPI QR Code
  if (trimmed.startsWith('upi://pay')) {
    try {
      const url = new URL(trimmed);
      const pa = url.searchParams.get('pa') || '';
      const pn = url.searchParams.get('pn') || 'Merchant';
      const am = url.searchParams.get('am') || '';
      return {
        kind: 'upi_qr',
        rawCode: trimmed,
        upi: { pa, pn, am },
        note: `UPI QR detected for ${pn} (${pa})`,
      };
    } catch {
      // not a strict URL, parse regex
      const paMatch = trimmed.match(/[?&]pa=([^&]+)/i);
      const pnMatch = trimmed.match(/[?&]pn=([^&]+)/i);
      const amMatch = trimmed.match(/[?&]am=([^&]+)/i);
      return {
        kind: 'upi_qr',
        rawCode: trimmed,
        upi: {
          pa: paMatch ? decodeURIComponent(paMatch[1]) : '',
          pn: pnMatch ? decodeURIComponent(pnMatch[1]) : 'Merchant',
          am: amMatch ? decodeURIComponent(amMatch[1]) : '',
        },
        note: 'UPI Payment QR detected',
      };
    }
  }

  // 2. Check if the code is a JSON Kirana QR code
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      const name = parsed.name || parsed.title || parsed.item_name || 'Scanned QR Item';
      const mrp = Number(parsed.mrp || parsed.selling_price || parsed.price || 0);
      const cost_price = Number(parsed.cost_price || Math.round(mrp * 0.85) || 0);
      const category = parsed.category || 'General Kirana';
      const unit = parsed.unit || 'pack';
      const expiry_date = parsed.expiry_date || parsed.expiry || getFutureDateString(90);
      const batch_number = parsed.batch_number || parsed.batch || `QR-${Date.now().toString().slice(-6)}`;
      const current_stock = Number(parsed.current_stock || parsed.stock || parsed.quantity || 1);

      return {
        kind: 'json_qr',
        rawCode: trimmed,
        item: {
          name,
          category,
          selling_price: mrp || 30,
          cost_price: cost_price || 25,
          current_stock: current_stock > 0 ? current_stock : 1,
          unit,
          expiry_date,
          batch_number,
        },
        note: 'Complete Kirana QR payload parsed',
      };
    } catch {
      // JSON syntax error, proceed to next checks
    }
  }

  // 3. Search in current inventory (batch number, id, or exact name)
  const inventoryMatch = existingInventory.find((it) => {
    if (it.batch_number && it.batch_number.toLowerCase() === trimmed.toLowerCase()) return true;
    if (it.id && it.id.toLowerCase() === trimmed.toLowerCase()) return true;
    if (it.name.toLowerCase() === trimmed.toLowerCase()) return true;
    return false;
  });

  if (inventoryMatch) {
    return {
      kind: 'inventory_match',
      rawCode: trimmed,
      inventoryItem: inventoryMatch,
      note: `Found in store inventory: "${inventoryMatch.name}"`,
    };
  }

  // 4. Search in Indian FMCG Catalog
  const cleanedDigits = trimmed.replace(/\D/g, '');
  if (cleanedDigits && COMMON_FMCG_BARCODES[cleanedDigits]) {
    const catalogItem = COMMON_FMCG_BARCODES[cleanedDigits];
    return {
      kind: 'catalog_match',
      rawCode: trimmed,
      item: {
        name: catalogItem.name,
        category: catalogItem.category,
        selling_price: catalogItem.mrp,
        cost_price: catalogItem.cost_price,
        current_stock: 1,
        unit: catalogItem.unit,
        expiry_date: getFutureDateString(catalogItem.shelf_days),
        batch_number: cleanedDigits,
      },
      note: `Verified FMCG barcode: ${catalogItem.name}`,
    };
  }

  // 5. Generic barcode or QR code
  // Extract clean number or text
  const isAllDigits = /^\d{6,14}$/.test(trimmed);
  const defaultCategory = 'Packaged Foods';

  return {
    kind: 'generic',
    rawCode: trimmed,
    item: {
      name: isAllDigits ? `Product #${trimmed.slice(-6)}` : trimmed.slice(0, 32),
      category: defaultCategory,
      selling_price: 30,
      cost_price: 25,
      current_stock: 1,
      unit: 'pack',
      expiry_date: getFutureDateString(90),
      batch_number: trimmed.slice(0, 24),
    },
    note: isAllDigits ? `Barcode scanned: ${trimmed}` : `QR Code scanned: ${trimmed.slice(0, 40)}`,
  };
}
