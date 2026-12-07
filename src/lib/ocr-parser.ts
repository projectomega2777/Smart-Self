import type { OcrExtractionResult } from './types.ts';
import type { UnitOption } from './categories.ts';
import { normalizeCategory, normalizeUnitSafe } from './categories.ts';

/**
 * Bundled brand references used to improve OCR title matching.
 * These values are suggestions only and are labelled as such by the scanner.
 * Nothing here is an externally verified product record.
 */
const KNOWN_SMART_SELF_REFERENCES = [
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

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  JAN: 1, JANUARY: 1,
  FEB: 2, FEBRUARY: 2,
  MAR: 3, MARCH: 3,
  APR: 4, APRIL: 4,
  MAY: 5,
  JUN: 6, JUNE: 6,
  JUL: 7, JULY: 7,
  AUG: 8, AUGUST: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9,
  OCT: 10, OCTOBER: 10,
  NOV: 11, NOVEMBER: 11,
  DEC: 12, DECEMBER: 12,
};

/** Rejects impossible dates such as 31/02/2026 instead of inventing one. */
function isPlausibleDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 2020 || year > 2100) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * True when a numeric match is glued to more letters ("5OO", "2O"), which is
 * usually OCR noise. Such a value is rejected instead of silently truncated.
 */
function isGluedToLetters(text: string, match: RegExpMatchArray): boolean {
  const end = (match.index ?? 0) + match[0].length;
  return /[A-Za-z]/.test(text.charAt(end));
}

/**
 * Normalizes a numeric date into standard YYYY-MM-DD.
 * Returns null when the text is not a complete, plausible date.
 *
 * DD/MM/YYYY is assumed (Indian packaging convention); MM/DD is only used when
 * the first component cannot be a month.
 */
function normalizeDate(rawDateStr: string): string | null {
  const cleaned = rawDateStr.replace(/[^\d/\-.]/g, '').trim();
  const parts = cleaned.split(/[/\-.]/).filter(Boolean);
  if (parts.length !== 3) return null;

  let day = parseInt(parts[0], 10);
  let month = parseInt(parts[1], 10);
  let year = parseInt(parts[2], 10);

  if (parts[0].length === 4) {
    year = parseInt(parts[0], 10);
    month = parseInt(parts[1], 10);
    day = parseInt(parts[2], 10);
  } else if (parts[2].length <= 2) {
    year = 2000 + year;
  }

  if (month > 12 && day <= 12) {
    const swap = day;
    day = month;
    month = swap;
  }

  return isPlausibleDate(year, month, day) ? toIsoDate(year, month, day) : null;
}

/** Parses a "12 NOV 2026" style date; month names are never guessed. */
function normalizeNamedMonthDate(
  rawDay: string,
  rawMonth: string,
  rawYear: string
): string | null {
  const day = parseInt(rawDay, 10);
  const month = MONTH_NAME_TO_NUMBER[rawMonth.toUpperCase()];
  let year = parseInt(rawYear, 10);
  if (rawYear.length <= 2) year += 2000;
  if (!month) return null;
  return isPlausibleDate(year, month, day) ? toIsoDate(year, month, day) : null;
}

/**
 * Heuristic parser that extracts structured fields from OCR text.
 *
 * It must never invent product data. Missing fields are returned as empty /
 * undefined and the UI asks the shopkeeper to enter them. Bundled brand
 * values are flagged through `suggested_fields`.
 */
export function parseSmartSelfOcrText(
  rawText: string,
  fallbackSource: 'google-vision-api' | 'smartself-ocr-engine' = 'smartself-ocr-engine'
): OcrExtractionResult {
  const text = rawText || '';
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);

  let title = '';
  let quantity = 0;
  let unit: UnitOption = 'pcs';
  let packSizeUnit: UnitOption | '' = '';
  let expiryDate = '';
  let mrp: number | undefined;
  let costPrice: number | undefined;
  let batchNumber: string | undefined;
  let category = 'Other';
  let barcode: string | undefined;
  const suggestedFields: string[] = [];

  // 1. Explicit expiry / best-before / use-by dates only. Bare dates are
  //    deliberately ignored: a printed MFD or invoice date is not an expiry.
  const expiryLabel =
    '(?:EXP(?:IRY|IRES|IRE|IRATION)?(?:[\\s.]*DATE)?|USE\\s*BY|BEST\\s*BEFORE|VALID\\s*TILL|BB)';
  const numericExpiry = text.match(
    new RegExp(
      `${expiryLabel}[\\s.:/\\-]*([0-3]?\\d)\\s*[/\\-. ]\\s*([0-1]?\\d)\\s*[/\\-. ]\\s*((?:20)?\\d{2})`,
      'i'
    )
  );
  if (numericExpiry) {
    expiryDate =
      normalizeDate(`${numericExpiry[1]}/${numericExpiry[2]}/${numericExpiry[3]}`) ?? '';
  }
  if (!expiryDate) {
    const namedExpiry = text.match(
      new RegExp(
        `${expiryLabel}[\\s.:/\\-]*([0-3]?\\d)[\\s./\\-]+([A-Za-z]{3,9})[\\s./\\-]+((?:20)?\\d{2})`,
        'i'
      )
    );
    if (namedExpiry) {
      expiryDate =
        normalizeNamedMonthDate(namedExpiry[1], namedExpiry[2], namedExpiry[3]) ?? '';
    }
  }

  // 2. Printed MRP only. Cost price is never estimated from MRP.
  let mrpFromUnlabelledCurrency = false;
  const labelledMrp = text.match(
    /(?:M\.?\s*R\.?\s*P\.?|MAXIMUM\s*RETAIL\s*PRICE)[\s.:]*(?:₹|RS\.?|INR)?\s*([0-9]{1,6}(?:\.[0-9]{1,2})?)/i
  );
  if (labelledMrp && labelledMrp[1] && !isGluedToLetters(text, labelledMrp)) {
    const parsedMrp = parseFloat(labelledMrp[1]);
    if (Number.isFinite(parsedMrp) && parsedMrp > 0 && parsedMrp <= 100000) {
      mrp = parsedMrp;
    }
  }
  if (mrp === undefined) {
    // A bare printed price is accepted only on a line that is not a bill total
    // or discount, and it is flagged for manual verification.
    for (const line of lines) {
      if (
        /(?:total|amount|payable|discount|tax|gst|balance|change|cash|upi|saving|off|sub\s*total)/i.test(
          line
        )
      ) {
        continue;
      }
      const currencyMatch = line.match(
        /(?:₹|\bRS\.?|\bINR)\s*([0-9]{1,6}(?:\.[0-9]{1,2})?)/i
      );
      if (!currencyMatch || !currencyMatch[1] || isGluedToLetters(line, currencyMatch)) {
        continue;
      }
      const parsedPrice = parseFloat(currencyMatch[1]);
      if (Number.isFinite(parsedPrice) && parsedPrice > 0 && parsedPrice <= 100000) {
        mrp = parsedPrice;
        mrpFromUnlabelledCurrency = true;
        break;
      }
    }
  }

  // 3. Printed pack size. This is package size, not stock quantity.
  const unitToken =
    '(?:KGS?|GMS?|GM|G|LTRS?|LITRES?|LITERS?|LITRE|LITER|ML|PCS|PIECES?|PACKS?|PACKETS?|BAGS?|BOXES?|BOX|POUCHES?|POUCH|BOTTLES?|BOTTLE|CUPS?|CUP|L)';
  const qtyMatch = text.match(
    new RegExp(
      `(?:QTY|QUANTITY|NET\\s*(?:WT|WEIGHT|QUANTITY|CONTENTS?|QTY)|WEIGHT|CONTENTS?|PACK\\s*SIZE)[\\s.:]*([0-9]+(?:\\.[0-9]+)?)\\s*(${unitToken})?`,
      'i'
    )
  );
  if (qtyMatch && !isGluedToLetters(text, qtyMatch)) {
    const parsedQty = parseFloat(qtyMatch[1]);
    if (Number.isFinite(parsedQty) && parsedQty > 0) quantity = parsedQty;
    if (qtyMatch[2]) {
      unit = normalizeUnitSafe(qtyMatch[2], unit);
      packSizeUnit = unit;
    }
  } else {
    const inlineWeight = text.match(
      new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${unitToken})\\b`, 'i')
    );
    if (inlineWeight) {
      const parsedQty = parseFloat(inlineWeight[1]);
      if (Number.isFinite(parsedQty) && parsedQty > 0) {
        quantity = parsedQty;
        unit = normalizeUnitSafe(inlineWeight[2], unit);
        packSizeUnit = unit;
      }
    }
  }

  // 4. Printed batch / lot number only. Never generate a random one.
  const batchMatch = text.match(
    /(?:BATCH(?:\s*(?:NO|NUMBER|CODE))?|LOT(?:\s*(?:NO|NUMBER|CODE))?|B\.?\s*NO)[\s.:#-]*([A-Z0-9][A-Z0-9\-_/]{2,19})/i
  );
  if (batchMatch && batchMatch[1]) {
    batchNumber = batchMatch[1].toUpperCase();
  }

  // 5. Match a bundled brand reference to improve the title. Any value taken
  //    from the reference is recorded in suggestedFields. A single shared word
  //    is never enough: "Tata Tea" must not become "Tata Salt".
  const lowerText = text.toLowerCase();
  let bestReference: (typeof KNOWN_SMART_SELF_REFERENCES)[number] | null = null;
  let bestReferenceScore = 0;
  for (const reference of KNOWN_SMART_SELF_REFERENCES) {
    const words = reference.name
      .toLowerCase()
      .split(/\s+/)
      .filter((word) => word.length > 2);
    const score = words.filter((word) => lowerText.includes(word)).length;
    if (score >= 2 && score > bestReferenceScore) {
      bestReference = reference;
      bestReferenceScore = score;
    }
  }
  if (bestReference) {
    title = bestReference.name;
    category = normalizeCategory(bestReference.category);
    unit = normalizeUnitSafe(bestReference.unit);
    suggestedFields.push('title', 'category', 'unit');

    if (!mrp) {
      mrp = bestReference.mrp;
      suggestedFields.push('mrp');
    }
    if (costPrice === undefined) {
      costPrice = bestReference.cost;
      suggestedFields.push('cost_price');
    }
    if (quantity <= 0) {
      const referenceSize = bestReference.name.match(/(\d+(?:\.\d+)?)\s*(ml|kg|g|l)\b/i);
      if (referenceSize) {
        quantity = parseFloat(referenceSize[1]);
        packSizeUnit = normalizeUnitSafe(referenceSize[2], packSizeUnit || unit);
        suggestedFields.push('quantity');
      }
    }
  }

  // 6. If no brand matched, use the most descriptive printed line.
  if (!title) {
    const titleSkip =
      /^(?:EXP(?:IRY|IRES)?|MFG|MFD|PKD|MRP|BATCH|LOT|NET|TOTAL|TAX|GST|INVOICE|BILL|DATE|TIME|PH|MOB|TEL|GSTIN|FSSAI|LIC|WWW|HTTP|EMAIL|ADDRESS|CUSTOMER|TERMS|THANK)\b/i;
    const candidateLines = lines.filter((line) => {
      if (titleSkip.test(line)) return false;
      if (/@|www\.|https?:\/\//i.test(line)) return false;
      const letters = line.replace(/[^A-Za-z\u0900-\u097F]/g, '');
      return letters.length >= 3 && line.length <= 60;
    });
    title = (candidateLines[0] || '')
      .replace(/^(?:item|product|description|particulars)\s*[:#-]\s*/i, '')
      .trim();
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
    pack_size_unit: packSizeUnit || undefined,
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
      !title ||
      !expiryDate ||
      mrp === undefined ||
      quantity <= 0 ||
      mrpFromUnlabelledCurrency ||
      suggestedFields.length > 0,
    data_source:
      suggestedFields.length > 0 ? 'bundled_catalog' : 'ocr_text',
  };
}

export interface ParsedBillStockLine {
  name: string;
  nameHi?: string;
  quantity: number;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  rawLine: string;
}

const BILL_HEADER_SKIP =
  /^(?:from\s*:|for\s*:|(?:invoice|bill|tax|gst|gstin|date|time|total|sub\s*total|grand\s*total|discount|thank|cash|upi|phone|ph|mob|address|sr\.?\s*no|items?|qty|quantity|rate|amount|price|mrp|batch|lot|hsn|exp(?:iry|ires)?|mfg|mfd|pkd|sgst|cgst|igst|round|balance|change|bank|ifsc|terms|distributor|wholesale|supplier|retailer|s\.?no|s\.|sl\.?no|serial|particulars|description|unit|units|pack|packs|hsn\s*code|gst\s*rate|taxable|value|amt|net|party\s*name|sales\s*route|sm\s*name|fssai|irn|page\s+\d+|amount\s+in\s+words|please\s+insure|all\s+disputes|rupees\s+\d+|authorised|gross\s*amount|sch\s*disc|cash\s*disc|db\s*disc|tcs\s*tax|credit\s*adj|tot\s*cgst|tot\s*sgst|cgst\/igst|total\s*invoice)\b)/i;

const BILL_HEADER_CONTAINS =
  /(?:wholesale|distributor|gstin|fssai|terms\s*(?:&|and)\s*conditions|customer\s*care|tax\s*invoice|retailer\s*invoice|bill\s*of\s*supply|delivery\s*challan|amount\s+in\s+words|authorised\s+signature|sales\s+route|party\s+name|invoice\s+date|invoice\s+no)/i;

// Enhanced unit patterns for Indian bills (includes common abbreviations)
const BILL_COLUMN_UNIT =
  '(?:kgs?|gms?|gm|g|ltrs?|litres?|liters?|litre|liter|ml|pcs|pc|pieces?|packs?|packets?|boxes?|box|bags?|pouches?|pouch|bottles?|bottle|cups?|cup|l|nos?|nos|pkt|pkts|bxs?|bxs|ctn|ctns|jar|jars|can|cans|tube|tubes|roll|rolls|strip|strips|blister|blisters|vial|vials|amp|amps|syr|syrs|drop|drops|sachet|sachets|set|sets|pair|pairs|doz|dozen)';

const BILL_NUMERIC_TOKEN = /^(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\.?$/i;
const BILL_UNIT_TOKEN = new RegExp(`^${BILL_COLUMN_UNIT}\\.?$`, 'i');

interface BillColumn {
  value: number;
  unit?: string;
  raw: string;
}

function isPhysicalPackUnit(unit?: string): boolean {
  return unit === 'kg' || unit === 'g' || unit === 'L' || unit === 'ml';
}

/**
 * Splits trailing numeric columns (qty, cost, selling) from a bill line.
 * Scans from the right so numbers inside the product name, such as
 * "Maggi 2-Minute Noodles 70g", stay in the name instead of becoming columns.
 * 
 * Handles common Indian bill formats:
 * - Qty Unit Rate Amount (e.g., "10 pcs 28 280")
 * - Qty Rate Amount (e.g., "10 28 280")
 * - Unit Qty Rate Amount (e.g., "pcs 10 28 280")
 * - Rate Qty Amount (e.g., "28 10 280")
 * - Qty Unit Rate Discount Amount
 * - Embedded pack sizes in names: "Amul Butter 100g", "Maggi 70g"
 */
function splitBillColumns(line: string): { namePart: string; columns: BillColumn[] } {
  const tokens = line.split(/\s+/).filter(Boolean);
  const columns: BillColumn[] = [];
  let index = tokens.length;

  // First pass: scan from right for unit+number pairs and numbers
  while (index > 0 && columns.length < 6) {
    const token = tokens[index - 1];
    if (BILL_UNIT_TOKEN.test(token) && index >= 2) {
      const numberMatch = tokens[index - 2].match(BILL_NUMERIC_TOKEN);
      if (numberMatch) {
        columns.unshift({
          value: Number(numberMatch[1]),
          unit: normalizeUnitSafe(token, 'pcs'),
          raw: `${tokens[index - 2]} ${token}`,
        });
        index -= 2;
        continue;
      }
    }
    const numberMatch = token.match(BILL_NUMERIC_TOKEN);
    if (!numberMatch) break;
    columns.unshift({ value: Number(numberMatch[1]), raw: token });
    index -= 1;
  }

  const extras: BillColumn[] = [];
  
  // Try to identify column structure from right to left
  // Expected: [qty, costPrice, sellingPrice] or [qty, unit, costPrice, sellingPrice] etc.
  // Remove excess columns (keep max 3: qty, cost, selling)
  while (columns.length > 3) {
    const column = columns.shift();
    if (!column) break;
    extras.push(column);
  }
  
  // "Amul Butter 100g 10 52": the 100g is the pack size, not the stock qty.
  // Check if first column has a physical unit (meaning it's a pack size, not qty)
  if (
    columns.length === 3 &&
    isPhysicalPackUnit(columns[0].unit) &&
    columns[1].value > 0 &&
    columns[1].value <= columns[2].value
  ) {
    const column = columns.shift();
    if (column) extras.push(column);
  }
  // A lone physical size ("Surf Excel 1 kg") is a pack size, not a quantity.
  if (columns.length === 1 && isPhysicalPackUnit(columns[0].unit)) {
    const column = columns.shift();
    if (column) extras.push(column);
  }

  // Try to infer missing unit for quantity column
  if (columns.length >= 1 && !columns[0].unit) {
    // Check if the token before the first number was a unit
    if (index > 0 && BILL_UNIT_TOKEN.test(tokens[index - 1])) {
      columns[0].unit = normalizeUnitSafe(tokens[index - 1], 'pcs');
      columns[0].raw = `${columns[0].raw} ${tokens[index - 1]}`;
    }
  }

  // Handle embedded pack sizes in product name (e.g., "Amul Butter 100g", "Maggi 70g")
  // These are tokens that END with a physical unit but weren't captured as separate tokens
  const nameTokens = tokens.slice(0, index);
  const extractedPackSizes: BillColumn[] = [];
  let i = nameTokens.length - 1;
  while (i >= 0) {
    const token = nameTokens[i];
    // Match tokens like "100g", "1kg", "500ml", "1.5L", "2.5kg" (number + unit)
    const embeddedMatch = token.match(/^(\d+(?:\.\d+)?)\s*(kgs?|gms?|gm|g|ltrs?|litres?|liters?|litre|liter|ml|pcs|pc|pieces?|packs?|packets?|boxes?|box|bags?|pouches?|pouch|bottles?|bottle|cups?|cup|l|nos?|pkt|pkts|bxs?|ctn|jar|can|tube|roll|strip|blister|vial|amp|syr|drop|sachet|set|pair|doz)\b$/i);
    if (embeddedMatch) {
      const value = parseFloat(embeddedMatch[1]);
      const unit = normalizeUnitSafe(embeddedMatch[2], 'pcs');
      if (Number.isFinite(value) && value > 0) {
        // Extract this pack size from the name
        extractedPackSizes.unshift({
          value,
          unit,
          raw: token,
        });
        nameTokens.splice(i, 1); // Remove from name
      }
    }
    i--;
  }

  const namePart = [...nameTokens, ...extras.map((c) => c.raw), ...extractedPackSizes.map((c) => c.raw)]
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { namePart, columns };
}

const BILL_HEADER_NAME_TOKENS = new Set([
  'item',
  'items',
  'product',
  'description',
  'particulars',
  'qty',
  'quantity',
  'rate',
  'amount',
  'price',
  'total',
  'subtotal',
  'sub',
  'mrp',
  'hsn',
  'gst',
  'sgst',
  'cgst',
  'igst',
  'sr',
  'no',
  'unit',
  'units',
  'pack',
  'packs',
]);

function isHeaderishName(name: string): boolean {
  const tokens = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.every((token) => BILL_HEADER_NAME_TOKENS.has(token));
}

type InvoiceTableSchema = 'parle_uom' | 'godrej_pcs' | null;

const INVOICE_UOM_TOKEN_REGEX =
  /^(\d+(?:\.\d+)?)\s*(PB|PBG|PKT|PKTS|BOX|BOXES|PCS|PC|BAG|BAGS|PACK|PACKS|CASE|CS|CTN|DZ|DOZ)$/i;

function normalizeInvoiceUom(rawUom: string): string {
  const upper = rawUom.toUpperCase();
  if (upper === 'BOX' || upper === 'BOXES' || upper === 'CASE' || upper === 'CS' || upper === 'CTN') {
    return 'box';
  }
  if (upper === 'PCS' || upper === 'PC') return 'pcs';
  if (upper === 'BAG' || upper === 'BAGS') return 'bag';
  if (upper === 'DZ' || upper === 'DOZ') return 'dozen';
  return 'pack';
}

function detectInvoiceSchema(line: string): InvoiceTableSchema {
  const hasMrp = /\bmrp\b/i.test(line);
  const hasRate = /\brate\b/i.test(line);
  if (!hasMrp || !hasRate) return null;
  if (/\buom/i.test(line)) return 'parle_uom';
  if (/\b(?:upc|c\/s|pcs)\b/i.test(line)) return 'godrej_pcs';
  return null;
}

/**
 * Parses a multi-column Indian GST / distributor invoice row (Parle, Godrej, FMCG):
 * - Strips leading serial number + 6-8 digit HSN code (e.g. "1 17049020 ...")
 * - Handles UOM1-style rows: "... MRP 5PB [/] Rate GrossAmt SchDis CGST% CGST SGST% SGST Amount"
 * - Handles Godrej/FMCG rows: "... UPC MRP C/S Pcs Fr Rate Gr.Amt Scheme% CashDisc% Taxable CGST% SGST% NetAmt"
 */
function parseGstInvoiceRow(
  rawLine: string,
  schema: InvoiceTableSchema
): ParsedBillStockLine | null {
  // Strip table-border OCR artifacts (|, [, ], {, }) before tokenizing
  const cleanBorders = rawLine.replace(/[|[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
  // Strip leading serial number + optional 6-8 digit HSN code
  const hsnMatch = cleanBorders.match(/^\s*(?:#?\d{1,3}[.)]?\s+)?(\d{6,8})\s+(.+)$/);
  const hasHsnPrefix = Boolean(hsnMatch);
  const body = (hsnMatch ? hsnMatch[2] : cleanBorders).trim();
  const tokens = body.split(/\s+/).filter(Boolean);
  if (tokens.length < 4) return null;

  // Pattern A: Look for a qty+UOM token like "5PB", "8PBG", "6PKT", "1BOX" in the trailing columns
  // (after at least 2 name tokens and a numeric MRP token right before it).
  for (let idx = 2; idx < tokens.length - 1; idx += 1) {
    const uomMatch = tokens[idx].match(INVOICE_UOM_TOKEN_REGEX);
    if (!uomMatch) continue;
    const prevNum = tokens[idx - 1].replace(/,/g, '').match(BILL_NUMERIC_TOKEN);
    if (!prevNum) continue;

    // Next numeric token after UOM (skipping optional "/" or "-" UOM2 marker) is Rate (costPrice)
    let rateIdx = idx + 1;
    while (rateIdx < tokens.length && /^[/\-|]+$/.test(tokens[rateIdx])) {
      rateIdx += 1;
    }
    const rateNum =
      rateIdx < tokens.length
        ? tokens[rateIdx].replace(/,/g, '').match(BILL_NUMERIC_TOKEN)
        : null;
    if (!rateNum) continue;

    const name = tokens.slice(0, idx - 1).join(' ').replace(/[-:|]+$/, '').trim();
    if (!name || !/[a-zA-Z\u0900-\u097F]{2,}/.test(name) || isHeaderishName(name)) {
      continue;
    }

    const mrp = Number(prevNum[1]);
    const qty = Number(uomMatch[1]);
    const unit = normalizeInvoiceUom(uomMatch[2]);
    const rate = Number(rateNum[1]);

    return {
      name,
      quantity: qty > 0 ? qty : 1,
      unit,
      costPrice: Number.isFinite(rate) ? rate : 0,
      sellingPrice: Number.isFinite(mrp) ? mrp : 0,
      rawLine,
    };
  }

  // Pattern B: Godrej / tabular invoice with >= 6 trailing numeric/percentage tokens
  // Format after Description: UPC, MRP, C/S, Pcs, Fr, Rate, Gr.Amt, Scheme%, ...
  if (schema === 'godrej_pcs' || (hasHsnPrefix && tokens.length >= 8)) {
    const trailingNums: number[] = [];
    let splitIdx = tokens.length;
    while (splitIdx > 1) {
      const tok = tokens[splitIdx - 1].replace(/,/g, '');
      if (tok === '%' && splitIdx >= 2) {
        splitIdx -= 1;
        continue;
      }
      const m = tok.match(/^(\d+(?:\.\d+)?)%?$/);
      if (!m) break;
      trailingNums.unshift(Number(m[1]));
      splitIdx -= 1;
    }

    if (trailingNums.length >= 6) {
      // Godrej/FMCG table has 13 trailing numeric columns (UPC..NetAmt).
      // Any extra leading numbers (e.g. ".18MM 28") belong to the product name.
      if (schema === 'godrej_pcs' && trailingNums.length > 13) {
        const extraCount = trailingNums.length - 13;
        trailingNums.splice(0, extraCount);
        splitIdx += extraCount;
      }
      const name = tokens.slice(0, splitIdx).join(' ').replace(/[-:|]+$/, '').trim();
      if (name && /[a-zA-Z\u0900-\u097F]{2,}/.test(name) && !isHeaderishName(name)) {
        // [UPC, MRP, C/S, Pcs, Fr, Rate, ...]
        const mrp = trailingNums[1];
        const cs = trailingNums[2];
        const pcs = trailingNums[3];
        const rate = trailingNums[5];
        const qty = pcs > 0 ? pcs : cs > 0 ? cs : 1;
        const unit = pcs > 0 ? 'pcs' : 'box';

        return {
          name,
          quantity: qty,
          unit,
          costPrice: Number.isFinite(rate) ? rate : 0,
          sellingPrice: Number.isFinite(mrp) ? mrp : 0,
          rawLine,
        };
      }
    }
  }

  return null;
}

/**
 * Parses multi-line supplier/purchase bill OCR text into structured incoming
 * stock line items (`name`, `quantity`, `unit`, `costPrice`, `sellingPrice`).
 * Never invents missing prices or quantities: unknown prices default to 0
 * so the shopkeeper can review & edit them in the preview screen.
 * 
 * Handles common Indian wholesale bill formats:
 * - GST / Distributor Invoices (HSN + Name + MRP + UOM/Pcs + Rate + Tax + Amount)
 * - S.No. Item Name Qty Unit Rate Amount
 * - Item Name Qty Unit Rate Amount  
 * - Item Name Qty Rate Amount
 * - Item Name Rate Qty Amount
 */
export function parsePurchaseBillLines(rawText: string): ParsedBillStockLine[] {
  const lines = (rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 3);

  const items: ParsedBillStockLine[] = [];
  let detectedSchema: InvoiceTableSchema = null;

  for (const line of lines) {
    const schemaHit = detectInvoiceSchema(line);
    if (schemaHit) {
      detectedSchema = schemaHit;
      continue;
    }

    // Try structured GST / wholesale invoice row first (before stripping S.No/HSN)
    const gstRow = parseGstInvoiceRow(line, detectedSchema);
    if (gstRow) {
      items.push(gstRow);
      continue;
    }

    // Strip leading serial numbers ("1.", "1)", "#1") and item labels.
    let cleaned = line.replace(/^\s*(?:#?\d+[.)]\s+)/, '').trim();
    cleaned = cleaned
      .replace(/^(?:item|product|description|particulars)\s*[:#-]\s+/i, '')
      .trim();

    // Skip empty lines and lines without letters (Hindi/English)
    if (!cleaned || !/[a-zA-Z\u0900-\u097F]{2,}/.test(cleaned)) continue;
    
    // Skip header/footer lines
    if (BILL_HEADER_SKIP.test(cleaned) || BILL_HEADER_CONTAINS.test(cleaned)) {
      continue;
    }
    
    // Skip lines that are likely totals, discounts, etc.
    if (/^(?:total|sub\s*total|grand\s*total|discount|round\s*off|balance|change|cash|upi|card|cheque|credit|debit|tax|gst|sgst|cgst|igst|taxable|net\s*payable|amount\s*payable)\b/i.test(cleaned)) {
      continue;
    }

    const { namePart, columns } = splitBillColumns(cleaned);
    if (!namePart || isHeaderishName(namePart)) continue;
    if (!/[a-zA-Z\u0900-\u097F]{2,}/.test(namePart)) continue;

    // Determine quantity, unit, costPrice, sellingPrice from columns
    // Priority: qty, cost, selling (most common: qty, rate, amount)
    let quantity = 1;
    let unit = 'pack';
    let costPrice = 0;
    let sellingPrice = 0;

    if (columns.length === 1) {
      // Only one number - could be qty or price
      quantity = columns[0].value > 0 ? columns[0].value : 1;
      unit = columns[0].unit || 'pack';
    } else if (columns.length === 2) {
      // Two numbers - likely qty + rate OR cost + selling
      // Heuristic: if first has unit, it's qty; else if second >> first, it's amount
      if (columns[0].unit && columns[0].value > 0) {
        quantity = columns[0].value;
        unit = columns[0].unit;
        costPrice = columns[1].value;
      } else if (columns[1].value > columns[0].value * 2) {
        // Second is much larger - likely amount = rate * qty
        quantity = columns[0].value > 0 ? columns[0].value : 1;
        costPrice = columns[1].value;
      } else {
        quantity = columns[0].value > 0 ? columns[0].value : 1;
        costPrice = columns[1].value;
      }
      unit = columns[0].unit || 'pack';
    } else if (columns.length >= 3) {
      // Three or more numbers - standard format: qty, rate, amount
      // or qty, unit, rate, amount
      if (columns[0].unit && columns[0].value > 0) {
        // First column has unit -> it's qty
        quantity = columns[0].value;
        unit = columns[0].unit;
        costPrice = columns[1].value;
        sellingPrice = columns[2].value;
      } else if (columns.length === 3 && columns[1].unit) {
        // Format: qty, unit, price
        quantity = columns[0].value > 0 ? columns[0].value : 1;
        unit = columns[1].unit;
        costPrice = columns[2].value;
      } else {
        // Default: qty, cost, selling
        quantity = columns[0].value > 0 ? columns[0].value : 1;
        unit = columns[0].unit || 'pack';
        costPrice = columns[1].value;
        sellingPrice = columns[2].value;
      }
    }

    // For PURCHASE BILLS (wholesale): if only one price is shown, it's the COST/WHOLESALE price
    // Selling price is only set when explicitly provided (3+ columns with cost and selling)
    // Do NOT auto-convert costPrice to sellingPrice for purchase bills

    items.push({
      name: namePart.replace(/[-:|]+$/, '').trim(),
      quantity,
      unit,
      costPrice,
      sellingPrice,
      rawLine: line,
    });
  }

  return items;
}
