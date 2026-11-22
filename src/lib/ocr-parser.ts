import type { OcrExtractionResult } from './types.ts';
import { normalizeCategory, normalizeUnit } from './categories.ts';

/**
 * Bundled brand references used to improve OCR title matching.
 * These values are suggestions only and are labelled as such by the scanner.
 * Nothing here is an externally verified product record.
 */
const KNOWN_KIRANA_REFERENCES = [
  { name: 'Amul Taaza Milk 500ml', category: 'Dairy & Bakery', unit: 'pack', mrp: 28, cost: 25 },
  { name: 'Amul Butter 100g', category: 'Dairy & Bakery', unit: 'pack', mrp: 58, cost: 52 },
  { name: 'Britannia Brown Bread 400g', category: 'Dairy & Bakery', unit: 'pack', mrp: 50, cost: 40 },
  { name: 'Mother Dairy Curd 400g', category: 'Dairy & Bakery', unit: 'cup', mrp: 36, cost: 32 },
  { name: 'Fortune Sunlite Sunflower Oil 1L', category: 'Oils & Ghee', unit: 'pouch', mrp: 145, cost: 125 },
  { name: 'Saffola Gold Blended Oil 1L', category: 'Oils & Ghee', unit: 'pouch', mrp: 175, cost: 155 },
  { name: 'Aashirvaad Shudh Chakki Atta 5kg', category: 'Grains & Flour', unit: 'bag', mrp: 245, cost: 210 },
  { name: 'Tata Salt Iodized 1kg', category: 'Spices & Staples', unit: 'pack', mrp: 28, cost: 22 },
  { name: 'Maggi 2-Minute Noodles 70g', category: 'Snacks & Instant', unit: 'pack', mrp: 14, cost: 12 },
  { name: 'Parle-G Gold Biscuits 100g', category: 'Snacks & Instant', unit: 'pack', mrp: 10, cost: 8.5 },
  { name: 'Haldiram Bhujia Sev 200g', category: 'Snacks & Instant', unit: 'pack', mrp: 60, cost: 48 },
  { name: 'Everest Turmeric Powder 100g', category: 'Spices & Staples', unit: 'box', mrp: 36, cost: 30 },
  { name: 'Surf Excel Easy Wash Detergent 1kg', category: 'Cleaning & Household', unit: 'pack', mrp: 140, cost: 115 },
  { name: 'Dettol Original Bath Soap 75g', category: 'Personal Care', unit: 'pack', mrp: 45, cost: 38 },
  { name: 'Colgate Strong Teeth Toothpaste 150g', category: 'Personal Care', unit: 'box', mrp: 110, cost: 95 },
  { name: 'Tata Tea Gold 250g', category: 'Snacks & Instant', unit: 'pack', mrp: 155, cost: 135 },
  { name: 'Red Label Tea 250g', category: 'Snacks & Instant', unit: 'pack', mrp: 140, cost: 122 },
];

/**
 * Normalizes a date string into standard YYYY-MM-DD.
 * Returns null when the text is not a complete, plausible date.
 */
function normalizeDate(rawDateStr: string): string | null {
  const cleaned = rawDateStr.replace(/[^\d\/-]/g, '').trim();
  const parts = cleaned.split(/[\/\-\.]/);
  if (parts.length !== 3) return null;

  let day = parseInt(parts[0], 10);
  let month = parseInt(parts[1], 10);
  let year = parseInt(parts[2], 10);

  if (parts[0].length === 4) {
    year = parseInt(parts[0], 10);
    month = parseInt(parts[1], 10);
    day = parseInt(parts[2], 10);
  } else if (year < 100) {
    year = 2000 + year;
  }

  if (day > 12 && month <= 12) {
    // DD/MM/YYYY
  } else if (month > 12 && day <= 12) {
    const temp = day;
    day = month;
    month = temp;
  }

  if (year >= 2024 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  return null;
}

/**
 * Heuristic parser that extracts structured fields from OCR text.
 *
 * It must never invent product data. Missing fields are returned as empty /
 * undefined and the UI asks the shopkeeper to enter them. Bundled brand
 * values are flagged through `suggested_fields`.
 */
export function parseKiranaOcrText(
  rawText: string,
  fallbackSource: 'google-vision-api' | 'kirana-ocr-engine' = 'kirana-ocr-engine'
): OcrExtractionResult {
  const text = rawText || '';
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);

  let title = '';
  let quantity = 0;
  let unit = 'pcs';
  let expiryDate = '';
  let mrp: number | undefined;
  let costPrice: number | undefined;
  let batchNumber: string | undefined;
  let category = 'Other';
  let barcode: string | undefined;
  const suggestedFields: string[] = [];

  // 1. Explicit expiry / best-before / use-by dates only.
  const expiryRegexes = [
    /(?:EXP(?:IRY)?|USE\s*BY|BEST\s*BEFORE|VALID\s*TILL|BB)[\s.:/]*([0-3]?[0-9][\/\-\.][0-1]?[0-9][\/\-\.](?:20)?\d{2})/i,
    /EXP\s*DATE[\s.:/]*([0-3]?[0-9][\/\-\.][0-1]?[0-9][\/\-\.](?:20)?\d{2})/i,
    /([0-3]?[0-9][\/\-\.][0-1]?[0-9][\/\-\.](?:20)\d{2})/,
  ];

  for (const regex of expiryRegexes) {
    const match = text.match(regex);
    if (match && match[1]) {
      const parsed = normalizeDate(match[1]);
      if (parsed) {
        expiryDate = parsed;
        break;
      }
    }
  }

  // 2. Printed MRP only. Cost price is never estimated from MRP.
  const mrpMatch = text.match(
    /(?:MRP|M\.R\.P\.?|RS\.?|₹)[\s.:]*([0-9]+(?:\.[0-9]{1,2})?)/i
  );
  if (mrpMatch && mrpMatch[1]) {
    const parsedMrp = parseFloat(mrpMatch[1]);
    if (Number.isFinite(parsedMrp) && parsedMrp > 0) mrp = parsedMrp;
  }

  // 3. Printed pack size. This is package size, not stock quantity.
  const qtyMatch = text.match(
    /(?:QTY|QUANTITY|NET\s*WT|NET\s*WEIGHT|WEIGHT|CONTENT|NET\s*QUANTITY)[\s.:]*([0-9]+(?:\.[0-9]+)?)\s*(KG|G|GM|L|LTR|LITRE|ML|PCS|PACK|BAG|BOX|POUCH)?/i
  );
  if (qtyMatch) {
    const parsedQty = parseFloat(qtyMatch[1]);
    if (Number.isFinite(parsedQty) && parsedQty > 0) quantity = parsedQty;
    if (qtyMatch[2]) unit = normalizeUnit(qtyMatch[2]);
  } else {
    const inlineWeight = text.match(/(\d+(?:\.\d+)?)\s*(ml|kg|gm|g|ltr|l|pcs|pack)/i);
    if (inlineWeight) {
      quantity = parseFloat(inlineWeight[1]) || 0;
      unit = normalizeUnit(inlineWeight[2]);
    }
  }

  // 4. Printed batch / lot number only. Never generate a random one.
  const batchMatch = text.match(
    /(?:BATCH|LOT|B\.NO|LOT\s*NO)[\s.:]*([A-Z0-9\-_]{3,15})/i
  );
  if (batchMatch && batchMatch[1]) {
    batchNumber = batchMatch[1].toUpperCase();
  }

  // 5. Match a bundled brand reference to improve the title. Any value taken
  //    from the reference is recorded in suggestedFields.
  const lowerText = text.toLowerCase();
  for (const reference of KNOWN_KIRANA_REFERENCES) {
    const words = reference.name
      .toLowerCase()
      .split(' ')
      .filter((word) => word.length > 2);
    const matchedWords = words.filter((word) => lowerText.includes(word)).length;
    if (matchedWords >= 2 || (words[0] && lowerText.includes(words[0]))) {
      title = reference.name;
      category = normalizeCategory(reference.category);
      unit = normalizeUnit(reference.unit);
      suggestedFields.push('title', 'category', 'unit');

      if (!mrp) {
        mrp = reference.mrp;
        suggestedFields.push('mrp');
      }
      if (costPrice === undefined) {
        costPrice = reference.cost;
        suggestedFields.push('cost_price');
      }
      break;
    }
  }

  // 6. If no brand matched, use the most descriptive printed line.
  if (!title) {
    const candidateLines = lines.filter((line) => {
      const clean = line.replace(/[^a-zA-Z0-9 ]/g, '').trim();
      return (
        clean.length > 4 &&
        clean.length < 60 &&
        !line.match(/^(EXP|MFG|MRP|BATCH|NET|TOTAL|TAX|INVOICE|DATE|PH|GSTIN|FSSAI)/i)
      );
    });
    title = candidateLines[0] || '';
  }

  // 7. Keyword category fallback only when no brand reference matched.
  if (category === 'Other' && title) {
    category = normalizeCategory(title);
  }

  const extractedFieldCount = [title, expiryDate, mrp, batchNumber, quantity > 0]
    .filter(Boolean).length;
  const confidence = Math.round((extractedFieldCount / 5) * 100) / 100;

  return {
    title,
    quantity,
    unit,
    expiry_date: expiryDate,
    mfg_date: '',
    mrp,
    cost_price: costPrice,
    batch_number: batchNumber,
    category,
    barcode,
    raw_text: text,
    source: fallbackSource,
    confidence,
    suggested_fields: suggestedFields,
    requires_manual_verification:
      !title || !expiryDate || !mrp || suggestedFields.length > 0,
    data_source:
      suggestedFields.length > 0 ? 'bundled_catalog' : 'ocr_text',
  };
}
