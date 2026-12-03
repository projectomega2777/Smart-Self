/**
 * Voice Billing Command Parser & Stock Matcher
 *
 * Pure domain module (zero React/storage dependencies) that parses a spoken
 * billing command such as:
 *   "3 lit milk"
 *   "3 lit duudh"
 *   "do kilo aata"
 *   "500 g sugar"
 *   "तीन लीटर दूध"
 * into a structured command and selects the most appropriate / closest
 * matching in-stock InventoryItem with the right billing quantity & unit.
 */

import type { InventoryItem } from '../types.ts';
import type { BaseUnit, Dimension } from '../units.ts';
import {
  detectUnit,
  parseSpokenQuantity,
} from './spoken-quantity.ts';

export interface ParsedBillingCommand {
  rawTranscript: string;
  productQuery: string;
  quantity: number;
  unit?: string;
  hasExplicitQuantity: boolean;
  /**
   * Optional rupee budget when spoken as an amount-based order, e.g.
   * "50 rupaye ki cheeni", "₹100 rice", "50 ka dudh".
   */
  amountRupees?: number;
  /**
   * Optional price-tag variant when spoken as "<price> wala", e.g.
   * "paint brush 20 wala" -> matches the ₹20 Paint Brush item/variant.
   */
  priceVariantRupees?: number;
  /**
   * Optional pack size mentioned as part of the product variant, e.g.
   * "half lit milk 10" -> desiredPackSize = 500 ml, quantity = 10.
   */
  desiredPackSize?: {
    dimension: Dimension;
    baseUnit: BaseUnit;
    amountBase: number;
  };
  /**
   * True when the user only named a fractional pack variant (e.g. "half lit milk")
   * without a separate count. Packaged items will ask for quantity; bulk items
   * (e.g. "aadha kilo chini") will use 0.5 kg.
   */
  isPackVariantOnly?: boolean;
}

export type VoiceBillingAction =
  | 'undo'
  | 'complete_bill'
  | 'set_cash'
  | 'set_upi'
  | { type: 'remove_item'; productQuery: string };

export interface InferredPackInfo {
  dimension: Dimension;
  baseUnit: BaseUnit;
  packSizeBase: number;
  isBulk: boolean;
}

export interface BillingStockMatch {
  item: InventoryItem;
  /** Quantity in `unit` to add to the bill. */
  quantity: number;
  /** Billing unit (e.g. 'pack', 'pcs', 'L', 'ml', 'kg', 'g'). */
  unit: string;
  /** Quantity in item's canonical base units (g / ml / pcs). */
  quantityBase: number;
  /** Available stock in `unit` after subtracting current cart items. */
  availableInUnit: number;
  /** True when available stock covers `quantity`. */
  hasEnoughStock: boolean;
  /** Days until expiry (<= 0 means expired), or null if no expiry date. */
  daysUntilExpiry: number | null;
  /** True when item is expired (daysUntilExpiry <= 0). */
  isExpired: boolean;
  /** True when no order quantity was spoken and the UI should ask the user for it. */
  needsQuantityInput?: boolean;
  /** Match score (0..1+). */
  score: number;
  /** Human-readable explanation of why this item/quantity was chosen. */
  matchReason: string;
}

export interface VoiceBillingResolution {
  command: ParsedBillingCommand;
  bestMatch: BillingStockMatch | null;
  alternatives: BillingStockMatch[];
}

// ─── Synonyms & Phonetic Normalization ───────────────────────────────────────

/**
 * Each group lists English, Hinglish, and Hindi (Devanagari) equivalents for
 * common kirana products. Every token in a group maps to the group's canonical
 * tag (index 0).
 */
const SYNONYM_GROUPS: string[][] = [
  ['milk', 'dudh', 'duudh', 'doodh', 'dood', 'दूध', 'दुध'],
  ['curd', 'dahi', 'yogurt', 'yoghurt', 'दही'],
  ['butter', 'makkhan', 'makhan', 'मक्खन'],
  ['ghee', 'ghi', 'घी'],
  ['paneer', 'panir', 'पनीर'],
  ['cheese', 'cheez', 'चीज़', 'पनीर'],
  ['flour', 'atta', 'aata', 'wheat', 'गेहूं', 'आटा'],
  ['rice', 'chawal', 'chaval', 'basmati', 'चावल'],
  ['sugar', 'cheeni', 'chini', 'shakkar', 'shakar', 'चीनी', 'शक्कर'],
  ['jaggery', 'gud', 'gur', 'गुड़'],
  ['salt', 'namak', 'नमक'],
  ['oil', 'tel', 'तेल'],
  ['lentils', 'dal', 'daal', 'toor', 'moong', 'masoor', 'urad', 'chana', 'दाल'],
  ['tea', 'chai', 'chay', 'चाय'],
  ['coffee', 'कॉफी', 'कॉफ़ी'],
  ['water', 'pani', 'paani', 'पानी'],
  ['bread', 'pav', 'double roti', 'ब्रेड', 'पाव'],
  ['egg', 'eggs', 'anda', 'ande', 'अंडा', 'अंडे'],
  ['biscuit', 'biscuits', 'biskut', 'cookies', 'बिस्कुट'],
  ['soap', 'sabun', 'साबुन'],
  ['detergent', 'surf', 'washing powder', 'सर्फ', 'डिटर्जेंट'],
  ['turmeric', 'haldi', 'हल्दी'],
  ['chilli', 'chili', 'mirch', 'mirchi', 'मिर्च'],
  ['cumin', 'jeera', 'jira', 'जीरा'],
  ['coriander', 'dhania', 'dhaniya', 'धनिया'],
  ['gram flour', 'besan', 'बेसन'],
  ['semolina', 'suji', 'sooji', 'rava', 'सूजी', 'रवा'],
  ['flattened rice', 'poha', 'पोहा'],
  ['refined flour', 'maida', 'मैदा'],
  ['noodles', 'maggi', 'maggie', 'मैगी'],
  ['potato', 'aloo', 'alu', 'आलू'],
  ['onion', 'pyaz', 'pyaj', 'प्याज'],
  ['tomato', 'tamatar', 'टमाटर'],
];

const SYNONYM_TO_GROUP = new Map<string, number>();
const PHONETIC_SYNONYM_TO_GROUP = new Map<string, number>();
SYNONYM_GROUPS.forEach((group, groupIndex) => {
  for (const term of group) {
    const lower = term.toLowerCase();
    SYNONYM_TO_GROUP.set(lower, groupIndex);
    PHONETIC_SYNONYM_TO_GROUP.set(phoneticNormalize(lower), groupIndex);
  }
});

/**
 * Filler / command words that are NOT part of a product name when spoken
 * around a billing command (e.g. "add 3 lit milk to bill", "3 lit dudh karo").
 */
const COMMAND_FILLER_WORDS = new Set([
  'add',
  'bill',
  'billing',
  'please',
  'pls',
  'plz',
  'to',
  'the',
  'in',
  'into',
  'for',
  'of',
  'karo',
  'kar',
  'do',
  'de',
  'dena',
  'dijiye',
  'daal',
  'daldo',
  'daaldo',
  'jodo',
  'jod',
  'lagao',
  'laga',
  'chahiye',
  'chaiye',
  'banao',
  'ka',
  'ki',
  'ke',
  'और',
  'का',
  'की',
  'के',
  'में',
  'को',
  'करो',
  'दो',
  'देना',
  'दीजिए',
  'डालो',
  'जोड़ो',
  'चाहिए',
  'bhai',
  'bhaiya',
  'bhaiyya',
  'bhaisahab',
  'sir',
  'madam',
  'ruko',
  'hello',
  'suno',
  'dekhna',
  'haan',
  'ji',
  'theek',
  'hai',
  'achha',
  'mere',
  'ko',
  'mujhe',
  'bhi',
  'yeh',
  'woh',
  'dedo',
  'chahiye',
  'wala',
  'wali',
  'wale',
  'वाला',
  'वाली',
  'वाले',
]);

const UNIT_TOKEN_SET = new Set([
  'pcs',
  'piece',
  'pieces',
  'pc',
  'नग',
  'पीस',
  'kg',
  'kgs',
  'kilo',
  'kilos',
  'kilogram',
  'kilograms',
  'किलो',
  'किलोग्राम',
  'g',
  'gm',
  'gms',
  'gram',
  'grams',
  'ग्राम',
  'l',
  'lit',
  'ltr',
  'ltrs',
  'litre',
  'litres',
  'liter',
  'liters',
  'लीटर',
  'ml',
  'milliliter',
  'millilitre',
  'मिलीलीटर',
  'pack',
  'packs',
  'packet',
  'packets',
  'pkt',
  'pkts',
  'पैकेट',
  'box',
  'boxes',
  'डिब्बा',
  'bag',
  'bags',
  'बोरी',
  'pouch',
  'pouches',
  'पाउच',
  'bottle',
  'bottles',
  'btl',
  'बोतल',
  'cup',
  'cups',
]);

const NUMBER_WORDS = new Set([
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty', 'fifty',
  'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'point',
  'half', 'aadha', 'adha', 'aadhi', 'dedh', 'dhai',
  'ek', 'ik', 'do', 'teen', 'tin', 'chaar', 'char', 'panch', 'paanch',
  'chhe', 'che', 'chah', 'saat', 'sat', 'aath', 'ath', 'nau', 'no', 'das', 'dus',
  'gyarah', 'barah', 'terah', 'chaudah', 'pandrah', 'solah', 'satrah', 'atharah',
  'unnis', 'bees', 'bis', 'pachees', 'pachchees', 'tees', 'tis', 'chalees',
  'pachas', 'pachaas', 'saath', 'sattar', 'assi', 'nabbe', 'sau', 'hazaar', 'hazar',
  'एक', 'दो', 'तीन', 'चार', 'पाँच', 'पांच', 'छह', 'छः', 'सात', 'आठ', 'नौ', 'दस',
  'आधा', 'आधी', 'डेढ़', 'डेढ', 'ढाई', 'सौ', 'हज़ार', 'हजार',
]);

// ─── Text Helpers ────────────────────────────────────────────────────────────

function normalizeDevanagariDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
}

function preprocessTranscript(text: string): string {
  return normalizeDevanagariDigits(text)
    .replace(/[₹,|/]/g, ' ')
    .replace(/[।!?;:()"'“”]/g, ' ')
    // Separate attached digits and units: "3lit" -> "3 lit", "500ml" -> "500 ml"
    .replace(/(\d+(?:\.\d+)?)([a-zA-Z\u0900-\u097F]+)/g, '$1 $2')
    .replace(/([a-zA-Z\u0900-\u097F]+)(\d+(?:\.\d+)?)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): string[] {
  return preprocessTranscript(text)
    .toLowerCase()
    .split(' ')
    .map((t) => t.replace(/^[^\w\u0900-\u097F.]+|[^\w\u0900-\u097F.]+$/g, ''))
    .filter(Boolean);
}

/**
 * Phonetic normalization for Hinglish words so "duudh" / "doodh" / "dudh"
 * all collapse to a common skeleton.
 */
function phoneticNormalize(token: string): string {
  if (/[\u0900-\u097F]/.test(token)) return token;
  return token
    .toLowerCase()
    .replace(/oo/g, 'u')
    .replace(/uu/g, 'u')
    .replace(/ee/g, 'i')
    .replace(/aa/g, 'a')
    .replace(/([a-z])\1+/g, '$1');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

// ─── Command Parsing ─────────────────────────────────────────────────────────

const PACK_FRACTION_WORDS: Record<string, number> = {
  half: 0.5,
  aadha: 0.5,
  adha: 0.5,
  aadhi: 0.5,
  'आधा': 0.5,
  'आधी': 0.5,
};

function parseUnitToBase(
  qty: number,
  rawUnit: string
): { dimension: Dimension; baseUnit: BaseUnit; amountBase: number; canonicalUnit: string } | null {
  const u = rawUnit.toLowerCase();
  let canonical: string | null = null;
  if (['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'किलो', 'किलोग्राम'].includes(u)) canonical = 'kg';
  else if (['g', 'gm', 'gms', 'gram', 'grams', 'ग्राम'].includes(u)) canonical = 'g';
  else if (['l', 'lit', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters', 'लीटर'].includes(u)) canonical = 'L';
  else if (['ml', 'milliliter', 'millilitre', 'मिलीलीटर'].includes(u)) canonical = 'ml';

  if (!canonical || !Number.isFinite(qty) || qty <= 0) return null;
  const converted = toBaseAmount(qty, canonical);
  if (!converted) return null;
  return { ...converted, canonicalUnit: canonical };
}

/**
 * Split a multi-item spoken utterance into individual item segments on
 * `aur`, `and`, `और`, `tatha`, `phir`, or commas.
 * Keeps only non-empty trimmed segments.
 */
export function splitVoiceBillingCommands(transcript: string): string[] {
  const trimmed = transcript.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/\s*,\s*/)
    .flatMap((chunk) =>
      chunk.split(/(?:^|\s)(?:aur|and|tatha|phir|और)(?=\s|$)/gi)
    )
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Parse a spoken billing action such as "undo", "wapas lo", "complete bill",
 * "bill karo", "cash", "nakad", "upi", "qr", "remove milk", or "milk hatao".
 * Returns null if the transcript is not a recognized action command.
 */
export function parseVoiceBillingAction(
  transcript: string
): VoiceBillingAction | null {
  const normalized = normalizeDevanagariDigits(transcript)
    .replace(/[।!?,.;:()"'“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!normalized) return null;

  if (
    /^(?:undo(?:\s+last|\s+karo)?|wapas(?:\s+lo)?|vapas(?:\s+lo)?|waapas(?:\s+lo)?|वापस(?:\s+लो)?|pichla\s+hatao)$/.test(
      normalized
    )
  ) {
    return 'undo';
  }

  if (
    /^(?:complete\s+bill|finish\s+bill|save\s+bill|done\s+bill|bill\s+complete|bill\s+karo|bill\s+banao|bill\s+save\s+karo|bill\s+finish\s+karo|बिल\s+करो|बिल\s+बनाओ|बिल\s+पूरा\s+करो)$/.test(
      normalized
    )
  ) {
    return 'complete_bill';
  }

  if (
    /^(?:(?:set|pay)\s+cash|cash(?:\s+payment|\s+karo)?|nakad|nagad|नकद|कैश)$/.test(
      normalized
    )
  ) {
    return 'set_cash';
  }

  // Explicit check for "qr code" before regex to avoid alternation issues
  if (normalized === 'qr code' || normalized === 'qr') {
    return 'set_upi';
  }
  if (
    /^(?:(?:set|pay)\s+upi|upi(?:\s+payment|\s+karo)?|upi\s+se|यूपीआई|क्यूआर(?:\s+कोड)?)$/.test(
      normalized
    )
  ) {
    return 'set_upi';
  }
  // Hindi QR variants spoken with spacing variations ("क्यू आर कोड")
  if (/^क्यू\s*आर(?:\s+कोड)?$/.test(normalized)) {
    return 'set_upi';
  }

  const removePrefix = normalized.match(
    /^(?:remove|delete|hatao|nikalo|nikaalo|हटाओ|निकालो)\s+(.+)$/
  );
  const removeSuffix = normalized.match(
    /^(.+?)\s+(?:hatao|nikalo|nikaalo|remove|delete|हटाओ|निकालो)$/
  );
  const rawTarget = (removePrefix?.[1] ?? removeSuffix?.[1] ?? '').trim();
  if (rawTarget) {
    const productQuery = rawTarget
      .replace(/^(?:bill\s+se|बिल\s+से)\s+/i, '')
      .replace(/\s+(?:from\s+bill|bill\s+se|बिल\s+से)$/i, '')
      .trim();
    if (productQuery) {
      return { type: 'remove_item', productQuery };
    }
  }

  return null;
}

/**
 * Extract a rupee-based amount (e.g. "50 rupaye ki cheeni", "20 rs ka tel",
 * "₹100 rice", "100 rupees sugar", "50 ka dudh") and return the amount plus
 * the remaining transcript with the rupee phrase removed.
 */
function extractRupeeBudget(transcript: string): {
  amountRupees: number;
  remainingTranscript: string;
} | null {
  const normalized = normalizeDevanagariDigits(transcript).trim();
  if (!normalized) return null;

  const patterns: RegExp[] = [
    // "₹100 rice" or "₹ 100 rice"
    /(?:^|\s)₹\s*(\d+(?:\.\d+)?)(?=\s|$)/i,
    // "50 rupaye ki cheeni", "20 rs ka tel", "100 rupees sugar", "100₹ rice"
    /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:₹|rs\.?|inr|rupees?|rupaye|rupay|rupaiye|रुपये|रुपए|रुपया|रु\.?)(?=\s|$)/i,
    // "rs 50 sugar", "rupees 100 sugar"
    /(?:^|\s)(?:rs\.?|inr|rupees?|rupaye|rupay|rupaiye|रुपये|रुपए|रुपया)\s*(\d+(?:\.\d+)?)(?=\s|$)/i,
    // "50 ka dudh", "50 ki cheeni", "50 ke biscuit"
    /(?:^|\s)(\d+(?:\.\d+)?)\s+(?:ka|ki|ke|का|की|के)(?=\s|$)/i,
  ];

  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const amount = Number(match[1]);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const idx = match.index ?? 0;
    const remainingTranscript = (
      normalized.slice(0, idx) +
      ' ' +
      normalized.slice(idx + match[0].length)
    )
      .replace(/\s+/g, ' ')
      .trim();

    return { amountRupees: amount, remainingTranscript };
  }

  return null;
}

/**
 * Extract a price-tag variant such as "paint brush 20 wala", "20 rupaye wala brush",
 * "20 rs wali pen", "20 वाला" and return the price plus the remaining transcript.
 */
function extractPriceVariant(transcript: string): {
  priceVariantRupees: number;
  remainingTranscript: string;
} | null {
  const normalized = normalizeDevanagariDigits(transcript).trim();
  if (!normalized) return null;

  const pattern =
    /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:₹|rs\.?|inr|rupees?|rupaye|rupay|rupaiye|रुपये|रुपए|रुपया|रु\.?)?\s*(?:wala|wali|wale|वाला|वाली|वाले)(?=\s|$)/i;
  const match = normalized.match(pattern);
  if (!match) return null;

  const price = Number(match[1]);
  if (!Number.isFinite(price) || price <= 0) return null;

  const idx = match.index ?? 0;
  const remainingTranscript = (
    normalized.slice(0, idx) +
    ' ' +
    normalized.slice(idx + match[0].length)
  )
    .replace(/\s+/g, ' ')
    .trim();

  return { priceVariantRupees: price, remainingTranscript };
}

/**
 * Parse a spoken billing transcript into `{ quantity, unit, productQuery }`.
 * Handles order quantities ("3 lit milk"), rupee-based orders ("50 rupaye ki cheeni"),
 * price-tag variants ("paint brush 20 wala"),
 * and pack-variant + count ("half lit milk 10", "10 aadha lit dudh", "half lit milk").
 * Returns null if no product name can be extracted.
 */
export function parseVoiceBillingCommand(
  transcript: string
): ParsedBillingCommand | null {
  const priceVariant = extractPriceVariant(transcript);
  const workingTranscript = priceVariant ? priceVariant.remainingTranscript : transcript;
  if (!workingTranscript) return null;

  const rupeeBudget = priceVariant ? null : extractRupeeBudget(workingTranscript);
  if (rupeeBudget) {
    const productTokens = tokenize(rupeeBudget.remainingTranscript).filter(
      (token) =>
        !/^\d+(?:\.\d+)?$/.test(token) &&
        !NUMBER_WORDS.has(token) &&
        !UNIT_TOKEN_SET.has(token) &&
        !COMMAND_FILLER_WORDS.has(token)
    );
    const productQuery = productTokens.join(' ').trim();
    if (!productQuery) return null;

    return {
      rawTranscript: transcript.trim(),
      productQuery,
      quantity: 1,
      hasExplicitQuantity: true,
      amountRupees: rupeeBudget.amountRupees,
    };
  }

  const cleaned = preprocessTranscript(workingTranscript);
  if (!cleaned) return null;

  // Check if the command contains a pack-size phrase (e.g. "half lit", "aadha lit", "0.5 lit", "500 ml")
  // alongside a separate count (e.g. "half lit milk 10" or "10 half lit milk").
  const packMatch = cleaned.match(
    /(?:^|\s)(\d+(?:\.\d+)?|half|aadha|adha|aadhi|आधा|आधी)\s*(kg|kgs|kilo|kilos|kilogram|kilograms|g|gm|gms|gram|grams|l|lit|ltr|ltrs|litre|litres|liter|liters|ml|किलो|किलोग्राम|ग्राम|लीटर|मिलीलीटर)(?=\s|$)/i
  );

  let desiredPackSize: ParsedBillingCommand['desiredPackSize'];
  let isPackVariantOnly = false;
  let textForQty = cleaned;

  if (packMatch) {
    const rawPackQty = packMatch[1].toLowerCase();
    const packQtyNum = PACK_FRACTION_WORDS[rawPackQty] ?? Number(rawPackQty);
    const packBase = parseUnitToBase(packQtyNum, packMatch[2]);

    if (packBase) {
      const withoutPack = (
        cleaned.slice(0, packMatch.index ?? 0) +
        ' ' +
        cleaned.slice((packMatch.index ?? 0) + packMatch[0].length)
      )
        .replace(/\s+/g, ' ')
        .trim();

      const remainingQty = withoutPack ? parseSpokenQuantity(withoutPack) : null;
      if (remainingQty && remainingQty.quantity > 0) {
        // e.g. "half lit milk 10" or "10 half lit milk" -> pack = 500ml, qty = 10
        desiredPackSize = {
          dimension: packBase.dimension,
          baseUnit: packBase.baseUnit,
          amountBase: packBase.amountBase,
        };
        textForQty = withoutPack;
      } else if (
        Object.prototype.hasOwnProperty.call(PACK_FRACTION_WORDS, rawPackQty) ||
        packQtyNum === 0.5
      ) {
        // e.g. "half lit milk" or "0.5 lit milk" without a separate count
        desiredPackSize = {
          dimension: packBase.dimension,
          baseUnit: packBase.baseUnit,
          amountBase: packBase.amountBase,
        };
        isPackVariantOnly = true;
      }
    }
  }

  const tokens = tokenize(cleaned);
  if (tokens.length === 0) return null;

  // Try extracting quantity & unit using the existing spoken-quantity parser.
  const parsedQty = parseSpokenQuantity(textForQty);
  const detectedUnit = desiredPackSize ? parsedQty?.unit : (parsedQty?.unit ?? detectUnit(textForQty));

  // Strip quantity tokens, unit tokens, and filler words to isolate product query.
  const productTokens: string[] = [];
  let strippedUnit = false;
  const packUnitTokens = desiredPackSize
    ? new Set(UNIT_TOKEN_SET)
    : null;

  for (const token of tokens) {
    if (/^\d+(?:\.\d+)?$/.test(token)) {
      continue;
    }
    if (NUMBER_WORDS.has(token)) {
      continue;
    }
    if (packUnitTokens && packUnitTokens.has(token)) {
      continue;
    }
    if (!strippedUnit && detectedUnit && UNIT_TOKEN_SET.has(token)) {
      // Only strip the unit token if it was used as the spoken unit
      strippedUnit = true;
      continue;
    }
    if (COMMAND_FILLER_WORDS.has(token)) {
      continue;
    }
    productTokens.push(token);
  }

  const productQuery = productTokens.join(' ').trim();
  if (!productQuery) return null;

  const hasExplicitQuantity = Boolean(
    !isPackVariantOnly && parsedQty && parsedQty.quantity > 0
  );

  return {
    rawTranscript: transcript.trim(),
    productQuery,
    quantity: parsedQty && parsedQty.quantity > 0 ? parsedQty.quantity : 1,
    unit: detectedUnit,
    hasExplicitQuantity,
    priceVariantRupees: priceVariant?.priceVariantRupees,
    desiredPackSize,
    isPackVariantOnly,
  };
}

// ─── Unit & Pack-Size Inference ──────────────────────────────────────────────

function toBaseAmount(quantity: number, unit: string): { baseUnit: BaseUnit; dimension: Dimension; amountBase: number } | null {
  const u = unit.trim();
  if (u === 'kg') return { baseUnit: 'g', dimension: 'mass', amountBase: Math.round(quantity * 1000 * 1000) / 1000 };
  if (u === 'g') return { baseUnit: 'g', dimension: 'mass', amountBase: Math.round(quantity * 1000) / 1000 };
  if (u === 'L') return { baseUnit: 'ml', dimension: 'volume', amountBase: Math.round(quantity * 1000 * 1000) / 1000 };
  if (u === 'ml') return { baseUnit: 'ml', dimension: 'volume', amountBase: Math.round(quantity * 1000) / 1000 };
  if (u === 'pcs') return { baseUnit: 'pcs', dimension: 'count', amountBase: Math.round(quantity * 1000) / 1000 };
  return null;
}

/**
 * Infer an item's pack size / dimension from explicit `pack_size_base`,
 * its stock/sale unit, or a size token in its product name (e.g. "500ml", "1L", "1 lit").
 */
export function inferItemPackInfo(item: InventoryItem): InferredPackInfo | null {
  const stockUnit = item.unit || 'pcs';
  const saleUnit = item.sale_unit || stockUnit;

  // 1. Explicit pack_size_base
  if (
    typeof item.pack_size_base === 'number' &&
    item.pack_size_base > 0 &&
    item.base_unit
  ) {
    const dimension: Dimension =
      item.base_unit === 'g' ? 'mass' : item.base_unit === 'ml' ? 'volume' : 'count';
    return {
      dimension,
      baseUnit: item.base_unit,
      packSizeBase: item.pack_size_base,
      isBulk: false,
    };
  }

  // 2. Direct bulk mass/volume item
  const bulkCheck = toBaseAmount(1, saleUnit) ?? toBaseAmount(1, stockUnit);
  if (bulkCheck && (bulkCheck.dimension === 'mass' || bulkCheck.dimension === 'volume')) {
    return {
      dimension: bulkCheck.dimension,
      baseUnit: bulkCheck.baseUnit,
      packSizeBase: bulkCheck.amountBase,
      isBulk: true,
    };
  }

  // 3. Parse pack size from item name (e.g. "Amul Taaza 500ml", "0.5 lit milk", "half lit milk", "Atta 5 kg")
  const nameLower = preprocessTranscript(item.name).toLowerCase();
  const match = nameLower.match(
    /(\d+(?:\.\d+)?|half|aadha|adha|aadhi|dedh|dhai|आधा|आधी|डेढ़|डेढ|ढाई)\s*(kg|kgs|kilo|g|gm|gms|gram|grams|l|lit|ltr|litre|litres|liter|liters|ml)\b/i
  );
  if (match) {
    const rawQty = match[1].toLowerCase();
    const wordFractions: Record<string, number> = {
      half: 0.5,
      aadha: 0.5,
      adha: 0.5,
      aadhi: 0.5,
      'आधा': 0.5,
      'आधी': 0.5,
      dedh: 1.5,
      'डेढ़': 1.5,
      'डेढ': 1.5,
      dhai: 2.5,
      'ढाई': 2.5,
    };
    const qty = wordFractions[rawQty] ?? Number(rawQty);
    const rawUnit = match[2].toLowerCase();
    let canonical: string | null = null;
    if (['kg', 'kgs', 'kilo'].includes(rawUnit)) canonical = 'kg';
    else if (['g', 'gm', 'gms', 'gram', 'grams'].includes(rawUnit)) canonical = 'g';
    else if (['l', 'lit', 'ltr', 'litre', 'litres', 'liter', 'liters'].includes(rawUnit)) canonical = 'L';
    else if (rawUnit === 'ml') canonical = 'ml';

    if (canonical && Number.isFinite(qty) && qty > 0) {
      const converted = toBaseAmount(qty, canonical);
      if (converted) {
        return {
          dimension: converted.dimension,
          baseUnit: converted.baseUnit,
          packSizeBase: converted.amountBase,
          isBulk: false,
        };
      }
    }
  }

  return null;
}

// ─── Product Name Scoring ────────────────────────────────────────────────────

function getSynonymGroup(token: string): number | undefined {
  const direct = SYNONYM_TO_GROUP.get(token.toLowerCase());
  if (direct !== undefined) return direct;
  return PHONETIC_SYNONYM_TO_GROUP.get(phoneticNormalize(token));
}

function scoreTokenAgainstItemTokens(
  queryToken: string,
  itemTokens: string[]
): number {
  const qLower = queryToken.toLowerCase();
  const qPhon = phoneticNormalize(qLower);
  const qGroup = getSynonymGroup(qLower);

  let best = 0;
  for (const itemToken of itemTokens) {
    const iLower = itemToken.toLowerCase();
    if (iLower === qLower) return 1.0;

    // Prefix match (e.g. "amul" vs "amul", "but" vs "butter")
    if (iLower.startsWith(qLower) && qLower.length >= 3) {
      best = Math.max(best, 0.9);
      continue;
    }

    // Synonym group match (e.g. "dudh" / "duudh" <-> "milk")
    if (qGroup !== undefined) {
      const iGroup = getSynonymGroup(iLower);
      if (iGroup === qGroup) {
        best = Math.max(best, 0.95);
        continue;
      }
    }

    // Phonetic match (e.g. "duudh" <-> "dudh")
    const iPhon = phoneticNormalize(iLower);
    if (qPhon === iPhon && qPhon.length >= 2) {
      best = Math.max(best, 0.92);
      continue;
    }

    // Fuzzy edit distance for minor ASR typos
    if (qPhon.length >= 4 && iPhon.length >= 4) {
      const dist = levenshtein(qPhon, iPhon);
      const maxLen = Math.max(qPhon.length, iPhon.length);
      if (dist <= 2 && dist / maxLen <= 0.35) {
        best = Math.max(best, 0.78 - dist * 0.1);
      }
    }
  }

  return best;
}

function scoreProductName(query: string, item: InventoryItem): number {
  const queryTokens = tokenize(query).filter(
    (t) => !UNIT_TOKEN_SET.has(t) && !/^\d+(?:\.\d+)?$/.test(t)
  );
  if (queryTokens.length === 0) return 0;

  const itemTokens = tokenize(item.name);
  const categoryTokens = tokenize(item.category || '');

  let total = 0;
  let matchedCount = 0;

  for (const qt of queryTokens) {
    const nameScore = scoreTokenAgainstItemTokens(qt, itemTokens);
    const catScore = scoreTokenAgainstItemTokens(qt, categoryTokens) * 0.4;
    const tokenScore = Math.max(nameScore, catScore);
    if (tokenScore >= 0.55) {
      matchedCount += 1;
    }
    total += tokenScore;
  }

  if (matchedCount === 0) return 0;
  // Average across query tokens, with a small bonus for covering all query tokens
  const avg = total / queryTokens.length;
  const coverageBonus = matchedCount === queryTokens.length ? 0.1 : 0;
  return avg + coverageBonus;
}

// ─── Stock & Quantity Resolution ─────────────────────────────────────────────

function getItemAvailableBase(
  item: InventoryItem,
  cartQuantityBase: number
): number {
  const stockBase =
    typeof item.current_stock_base === 'number'
      ? item.current_stock_base
      : Math.round(
          Number(item.current_stock || 0) *
            (item.stock_unit_factor ??
              (item.unit === 'kg' || item.unit === 'L' ? 1000 : 1)) *
            1000
        ) / 1000;
  return Math.max(0, Math.round((stockBase - cartQuantityBase) * 1000) / 1000);
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function isNearInteger(value: number): boolean {
  return Math.abs(value - Math.round(value)) < 1e-4;
}

function getDaysUntilExpiry(expiryDateStr?: string): number | null {
  if (!expiryDateStr) return null;
  const parts = expiryDateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [year, month, day] = parts;
  const expiry = new Date(year, month - 1, day);
  if (Number.isNaN(expiry.getTime())) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  expiry.setHours(0, 0, 0, 0);
  return Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

export interface MatchStockOptions {
  /** Include items with 0 stock (used when restocking / adding stock). */
  includeOutOfStock?: boolean;
  /** Maximum number of alternatives to return (default 3). */
  maxAlternatives?: number;
  /** Store-specific learned aliases mapping normalizedQuery -> itemId. */
  learnedAliases?: Record<string, string>;
}

/**
 * Match a parsed voice command against inventory items,
 * selecting the most appropriate / closest item and resolving the right
 * quantity and unit.
 */
export function matchVoiceCommandToStock(
  command: ParsedBillingCommand,
  items: InventoryItem[],
  cartLineItems: Array<{ itemId: string; quantityBase: number }> = [],
  options: MatchStockOptions = {}
): VoiceBillingResolution {
  const includeOutOfStock = Boolean(options.includeOutOfStock);
  const cartByItem = new Map<string, number>();
  for (const li of cartLineItems) {
    cartByItem.set(li.itemId, (cartByItem.get(li.itemId) ?? 0) + (li.quantityBase || 0));
  }

  const normalizedQuery = command.productQuery
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const aliasedItemId = options.learnedAliases?.[normalizedQuery];

  const requestedBase = command.unit
    ? toBaseAmount(command.quantity, command.unit)
    : null;

  const candidates: BillingStockMatch[] = [];

  for (const item of items) {
    const availableBase = getItemAvailableBase(item, cartByItem.get(item.id) ?? 0);
    if (!includeOutOfStock && availableBase <= 0) continue;

    const isLearnedAlias = Boolean(aliasedItemId && item.id === aliasedItemId);
    const nameScore = scoreProductName(command.productQuery, item);
    if (nameScore < 0.55 && !isLearnedAlias) continue;

    const packInfo = inferItemPackInfo(item);
    const defaultSaleUnit = item.sale_unit || item.unit || 'pcs';
    const itemUnitFactor =
      item.sale_unit_factor ??
      item.stock_unit_factor ??
      (defaultSaleUnit === 'kg' || defaultSaleUnit === 'L' ? 1000 : 1);

    let billingUnit = defaultSaleUnit;
    let billingQuantity = command.quantity;
    let quantityBase = roundQty(billingQuantity * itemUnitFactor);
    let unitFitScore = 0;
    let matchReason = 'Name match';
    let needsQuantityInput = !command.hasExplicitQuantity;

    if (
      typeof command.amountRupees === 'number' &&
      command.amountRupees > 0 &&
      typeof item.selling_price === 'number' &&
      item.selling_price > 0
    ) {
      const rawQty = command.amountRupees / item.selling_price;
      billingUnit = defaultSaleUnit;
      if (packInfo?.isBulk) {
        billingQuantity = roundQty(rawQty);
        matchReason = `₹${command.amountRupees} @ ₹${item.selling_price}/${billingUnit}`;
      } else {
        const rounded = Math.round(rawQty * 100) / 100;
        if (rounded >= 1 && isNearInteger(rounded)) {
          billingQuantity = Math.round(rounded);
          matchReason = `₹${command.amountRupees} (${billingQuantity} × ${item.name})`;
        } else {
          billingQuantity = rounded;
          matchReason =
            rounded < 1
              ? `₹${command.amountRupees} (<1 pack of ${item.name})`
              : `₹${command.amountRupees} (${billingQuantity} × ${item.name})`;
        }
      }
      quantityBase = roundQty(billingQuantity * itemUnitFactor);
      needsQuantityInput = false;
    } else if (command.desiredPackSize) {
      if (packInfo && !packInfo.isBulk && packInfo.dimension === command.desiredPackSize.dimension) {
        const ratio = packInfo.packSizeBase / command.desiredPackSize.amountBase;
        if (Math.abs(ratio - 1) < 1e-4) {
          unitFitScore = 0.65;
          matchReason = `Exact pack size match (${item.name})`;
        } else {
          unitFitScore = 0.25 / (1 + Math.abs(ratio - 1));
          matchReason = `Closest pack (${item.name})`;
        }
        billingUnit = defaultSaleUnit;
        if (command.isPackVariantOnly) {
          // User only named the pack ("half lit milk") without a count
          billingQuantity = 1;
          needsQuantityInput = true;
        } else {
          // User gave both pack size and count ("half lit milk 10" -> 10 packs)
          billingQuantity = command.quantity;
          needsQuantityInput = false;
        }
        quantityBase = roundQty(billingQuantity * itemUnitFactor);
      } else if (packInfo && packInfo.isBulk && packInfo.dimension === command.desiredPackSize.dimension) {
        // Bulk item (e.g. "aadha kilo cheeni" on Loose Sugar)
        if (command.isPackVariantOnly) {
          billingUnit = command.unit || defaultSaleUnit;
          billingQuantity = command.quantity;
          quantityBase = command.desiredPackSize.amountBase;
          needsQuantityInput = false;
        } else {
          billingUnit = defaultSaleUnit;
          billingQuantity = command.quantity;
          quantityBase = roundQty(billingQuantity * itemUnitFactor);
          needsQuantityInput = false;
        }
        unitFitScore = 0.45;
        matchReason = `Bulk ${billingUnit} match`;
      }
    } else if (requestedBase && packInfo && requestedBase.dimension === packInfo.dimension) {
      if (packInfo.isBulk) {
        // Bulk item (e.g. Loose Milk in L, Atta in kg): bill directly in requested unit
        billingUnit = command.unit!;
        billingQuantity = command.quantity;
        quantityBase = requestedBase.amountBase;
        unitFitScore = 0.45;
        matchReason = `Bulk ${billingUnit} match`;
      } else {
        // Packaged item (e.g. "1 lit milk" or "Amul Milk 500ml"):
        // compute how many packs equal the requested amount.
        const packsNeeded = requestedBase.amountBase / packInfo.packSizeBase;
        billingUnit = defaultSaleUnit;
        billingQuantity = roundQty(packsNeeded);
        quantityBase = roundQty(billingQuantity * itemUnitFactor);

        if (isNearInteger(packsNeeded) && packsNeeded >= 1) {
          billingQuantity = Math.round(packsNeeded);
          quantityBase = roundQty(billingQuantity * itemUnitFactor);
          // Prefer larger packs (fewer packs) when exact, e.g. 3 x 1L over 6 x 500ml
          unitFitScore = 0.5 + 0.15 / Math.max(1, billingQuantity);
          matchReason = `Exact pack match (${billingQuantity} × ${item.name})`;
        } else {
          // Fractional pack (e.g. 0.5 of 1L pack) — lower fit than exact pack
          unitFitScore = 0.15;
          matchReason = `Closest pack (${billingQuantity} × ${item.name})`;
        }
      }
    } else if (command.unit && command.unit === defaultSaleUnit) {
      unitFitScore = 0.4;
      matchReason = `Exact unit match (${billingUnit})`;
    } else if (requestedBase && packInfo && requestedBase.dimension !== packInfo.dimension) {
      // Incompatible dimension (e.g. asked for "3 lit" of a "kg" item)
      unitFitScore = -0.25;
      matchReason = 'Unit mismatch';
    }

    const availableInUnit = roundQty(availableBase / itemUnitFactor);
    const hasEnoughStock = includeOutOfStock
      ? true
      : quantityBase <= availableBase + 1e-6;
    const stockBonus = includeOutOfStock ? 0 : hasEnoughStock ? 0.25 : -0.15;
    const daysUntilExpiry = getDaysUntilExpiry(item.expiry_date);
    const isExpired = daysUntilExpiry !== null && daysUntilExpiry <= 0;
    const expiryPenalty = !includeOutOfStock && isExpired ? -1.0 : 0;
    const aliasBonus = isLearnedAlias ? 1.5 : 0;

    let priceVariantScore = 0;
    if (
      typeof command.priceVariantRupees === 'number' &&
      command.priceVariantRupees > 0
    ) {
      const targetPrice = command.priceVariantRupees;
      const sellingMatches =
        typeof item.selling_price === 'number' &&
        Math.abs(item.selling_price - targetPrice) < 0.01;

      if (sellingMatches) {
        priceVariantScore = 0.75;
        matchReason = `₹${targetPrice} variant match (${item.name})`;
        // If user said "paint brush 20 wala" without an explicit count, default to 1
        if (!command.hasExplicitQuantity) {
          billingQuantity = 1;
          quantityBase = roundQty(billingQuantity * itemUnitFactor);
          needsQuantityInput = false;
        }
      } else {
        priceVariantScore = -0.2;
      }
    }

    const totalScore =
      nameScore +
      unitFitScore +
      stockBonus +
      expiryPenalty +
      aliasBonus +
      priceVariantScore;

    candidates.push({
      item,
      quantity: billingQuantity,
      unit: billingUnit,
      quantityBase,
      availableInUnit,
      hasEnoughStock,
      daysUntilExpiry,
      isExpired,
      needsQuantityInput,
      score: Math.round(totalScore * 1000) / 1000,
      matchReason,
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  const maxAlternatives = options.maxAlternatives ?? 3;
  return {
    command,
    bestMatch: candidates[0] ?? null,
    alternatives: candidates.slice(1, 1 + maxAlternatives),
  };
}

/**
 * Quick Stock Check by Customer Demand:
 * Parses any spoken or typed customer demand (e.g. "1 lit milk", "5 kg aata",
 * "cheeni", "maggi") and returns all matching items across stock (including
 * out-of-stock items) ranked by closest fit, with exact availability status.
 */
export function searchStockByDemand(
  demandText: string,
  items: InventoryItem[],
  options: MatchStockOptions = {}
): {
  command: ParsedBillingCommand | null;
  matches: BillingStockMatch[];
} {
  const command = parseVoiceBillingCommand(demandText);
  if (!command) {
    return { command: null, matches: [] };
  }

  const resolution = matchVoiceCommandToStock(command, items, [], {
    includeOutOfStock: true,
    maxAlternatives: 10,
    learnedAliases: options.learnedAliases,
  });

  // In stock-check mode, recompute true `hasEnoughStock` against actual stock
  // (since includeOutOfStock sets hasEnoughStock=true for restocking).
  const allMatches = [
    ...(resolution.bestMatch ? [resolution.bestMatch] : []),
    ...resolution.alternatives,
  ].map((m) => ({
    ...m,
    hasEnoughStock:
      m.availableInUnit > 0 && m.quantity <= m.availableInUnit + 1e-6,
  }));

  return {
    command,
    matches: allMatches,
  };
}

// ─── Multi-Customer Passive Voice Routing & Keyword Extraction ───────────────

export interface CustomerRoutingResult {
  /** 1-based customer slot index, e.g. 1 for "customer 1" / "pehla". */
  targetCustomerIndex?: number;
  /** True when user asked to open a new customer slot ("naya customer", "next customer"). */
  createNewCustomer?: boolean;
  /** True when user asked to open billing for the active/specified customer ("bill customer 1"). */
  triggerBilling?: boolean;
  /** Remaining item transcript after stripping the customer-routing prefix. */
  remainingTranscript: string;
}

const ORDINAL_CUSTOMER_MAP: Record<string, number> = {
  '1': 1,
  one: 1,
  first: 1,
  ek: 1,
  pehla: 1,
  pahla: 1,
  पहला: 1,
  एक: 1,
  '2': 2,
  two: 2,
  second: 2,
  do: 2,
  dusra: 2,
  doosra: 2,
  दूसरा: 2,
  दो: 2,
  '3': 3,
  three: 3,
  third: 3,
  teen: 3,
  teesra: 3,
  tisra: 3,
  तीसरा: 3,
  तीन: 3,
  '4': 4,
  four: 4,
  fourth: 4,
  char: 4,
  chautha: 4,
  चौथा: 4,
  चार: 4,
  '5': 5,
  five: 5,
  fifth: 5,
  paanch: 5,
  panchwa: 5,
  पांचवां: 5,
  पांच: 5,
};

/**
 * Parse customer-switching or new-customer voice commands, either standalone
 * ("customer 2", "naya customer", "pehla") or as a prefix before an item
 * ("customer 2, paint brush 20 wala").
 */
export function parseCustomerRoutingCommand(
  transcript: string
): CustomerRoutingResult | null {
  const normalized = normalizeDevanagariDigits(transcript)
    .replace(/[।!?;:()"'“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return null;

  // "naya customer ...", "new customer ...", "next customer ...", "agla customer ..."
  const newCustMatch = normalized.match(
    /^(?:naya|new|next|agla|नया|अगला)\s+(?:customer|grahak|ग्राहक)(?:[\s,]+(.*))?$/i
  );
  if (newCustMatch) {
    return {
      createNewCustomer: true,
      remainingTranscript: (newCustMatch[1] || '').trim(),
    };
  }

  // "bill customer 1", "customer 2 bill karo"
  const billCustMatch = normalized.match(
    /^(?:bill\s+(?:customer|grahak)\s+([a-z0-9\u0900-\u097F]+)|(?:customer|grahak)\s+([a-z0-9\u0900-\u097F]+)\s+(?:bill|बिल)(?:\s+(?:karo|banao|करो|बनाओ))?)$/i
  );
  if (billCustMatch) {
    const key = (billCustMatch[1] || billCustMatch[2] || '').toLowerCase();
    const idx = ORDINAL_CUSTOMER_MAP[key] ?? (Number(key) || undefined);
    if (idx && idx >= 1 && idx <= 12) {
      return {
        targetCustomerIndex: idx,
        triggerBilling: true,
        remainingTranscript: '',
      };
    }
  }

  // "customer 2 ...", "c2 ...", "grahak 2 ..."
  const custMatch = normalized.match(
    /^(?:customer|grahak|ग्राहक)\s+([a-z0-9\u0900-\u097F]+)(?:[\s,]+(.*))?$/i
  );
  if (custMatch) {
    const key = custMatch[1].toLowerCase();
    const idx = ORDINAL_CUSTOMER_MAP[key] ?? (Number(key) || undefined);
    if (idx && idx >= 1 && idx <= 12) {
      return {
        targetCustomerIndex: idx,
        remainingTranscript: (custMatch[2] || '').trim(),
      };
    }
  }

  // Standalone ordinal like "pehla customer", "dusra customer"
  const ordCustMatch = normalized.match(
    /^(pehla|pahla|पहला|dusra|doosra|दूसरा|teesra|tisra|तीसरा|chautha|चौथा|first|second|third|fourth)\s+(?:customer|grahak|ग्राहक)(?:[\s,]+(.*))?$/i
  );
  if (ordCustMatch) {
    const idx = ORDINAL_CUSTOMER_MAP[ordCustMatch[1].toLowerCase()];
    if (idx) {
      return {
        targetCustomerIndex: idx,
        remainingTranscript: (ordCustMatch[2] || '').trim(),
      };
    }
  }

  return null;
}

export type PassiveVoiceEvent =
  | { type: 'switch_customer'; customerIndex: number }
  | { type: 'new_customer' }
  | { type: 'bill_customer'; customerIndex?: number }
  | { type: 'action'; action: VoiceBillingAction }
  | { type: 'item'; match: BillingStockMatch; command: ParsedBillingCommand };

/**
 * Keyword-only passive extractor for noisy/hurried counter speech.
 * Splits utterances, routes customer-switching phrases, and only emits item
 * matches whose score meets `minScore` (default 0.75) or learned aliases so
 * background chatter is silently ignored.
 * 
 * Improvements:
 * - Stronger chatter detection: requires actionable keywords (item names, quantities, units, prices)
 * - Better segment merging for trailing modifiers ("do packet", "2 wala")
 * - Explicit ignore list for common conversational fillers
 */
export function extractPassiveVoiceCommands(
  transcript: string,
  items: InventoryItem[],
  options: MatchStockOptions & { minScore?: number } = {}
): {
  events: PassiveVoiceEvent[];
  ignoredSegments: string[];
} {
  const minScore = options.minScore ?? 0.75;
  const rawSegments = splitVoiceBillingCommands(transcript);
  const segments: string[] = [];

  // Common conversational chatter words that should never trigger item matching
  const CHATTER_FILLERS = new Set([
    // Hindi/English conversational
    'bhai', 'bhaiya', 'bhaiyya', 'bhaisahab', 'sir', 'madam', 'didi', 'behen',
    'ruko', 'ruk', 'wait', 'hello', 'hi', 'haan', 'hmm', 'ji', 'theek', 'hai',
    'achha', 'accha', 'ok', 'okay', 'thik', 'chal', 'chalo', 'sun', 'suno',
    'ek', 'minute', 'minit', 'second', 'sec', 'zara', 'jara', 'please', 'pls',
    'kya', 'kyun', 'kyon', 'kaise', 'kahan', 'kab', 'kon', 'kaun',
    // Family/casual
    'mummy', 'papa', 'beta', 'beti', 'baba', 'dada', 'dadi',
    // Interjections
    'arre', 'arey', 'accha', 'vah', 'wah', 'o', 'oh', 'ah', 'uh',
  ]);

  // Actionable keywords that indicate a real item command
  const ACTIONABLE_KEYWORDS = new Set([
    ...Array.from(UNIT_TOKEN_SET),
    ...Array.from(NUMBER_WORDS),
    ...Array.from(COMMAND_FILLER_WORDS),
    'wala', 'wali', 'wale', 'वाला', 'वाली', 'वाले',
    'rupees', 'rupaye', 'rs', '₹', 'रुपये', 'रुपए',
    'packet', 'pack', 'packets', 'पैकेट',
    'piece', 'pieces', 'pcs', 'नग', 'पीस',
    'bottle', 'bottles', 'बोतल',
    'box', 'boxes', 'डिब्बा',
    'bag', 'bags', 'बोरी',
    'pouch', 'pouches', 'पाउच',
    'cup', 'cups', 'कप',
    'half', 'aadha', 'adha', 'aadhi', 'आधा', 'आधी',
    'dedh', 'डेढ़', 'डेढ', 'dhai', 'ढाई',
    'quarter', 'चौथाई',
    'undo', 'wapas', 'vapas', 'वापस',
    'complete', 'bill', 'बिल',
    'cash', 'nakad', 'नकद',
    'upi', 'qr', 'यूपीआई', 'क्यूआर',
    'remove', 'hatao', 'हटाओ', 'nikalo', 'निकालो',
  ]);

  for (const part of rawSegments) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    // Check if this segment is pure chatter (no actionable keywords)
    const partTokens = tokenize(trimmed);
    const hasActionableKeyword = partTokens.some(t => ACTIONABLE_KEYWORDS.has(t));
    const isPureChatter = partTokens.length > 0 && 
      partTokens.every(t => CHATTER_FILLERS.has(t) || !ACTIONABLE_KEYWORDS.has(t)) &&
      !hasActionableKeyword;

    if (isPureChatter) {
      // Silently ignore pure conversational chatter
      continue;
    }

    // Merge trailing quantity/unit/price-only segment (e.g. "hair color, do packet")
    const isModifierOnly =
      segments.length > 0 &&
      !parseCustomerRoutingCommand(trimmed) &&
      !parseVoiceBillingAction(trimmed) &&
      parseVoiceBillingCommand(trimmed) === null &&
      parseVoiceBillingCommand(segments[segments.length - 1]) !== null &&
      (parseSpokenQuantity(trimmed) !== null || extractPriceVariant(trimmed) !== null);

    if (isModifierOnly) {
      segments[segments.length - 1] = `${segments[segments.length - 1]} ${trimmed}`;
    } else {
      segments.push(trimmed);
    }
  }

  const events: PassiveVoiceEvent[] = [];
  const ignoredSegments: string[] = [];

  for (const segment of segments) {
    const routing = parseCustomerRoutingCommand(segment);
    let workingSegment = segment;

    if (routing) {
      if (routing.createNewCustomer) {
        events.push({ type: 'new_customer' });
      } else if (routing.triggerBilling) {
        events.push({
          type: 'bill_customer',
          customerIndex: routing.targetCustomerIndex,
        });
      } else if (routing.targetCustomerIndex) {
        events.push({
          type: 'switch_customer',
          customerIndex: routing.targetCustomerIndex,
        });
      }
      workingSegment = routing.remainingTranscript;
      if (!workingSegment) continue;
    }

    const action = parseVoiceBillingAction(workingSegment);
    if (action) {
      events.push({ type: 'action', action });
      continue;
    }

    const cmd = parseVoiceBillingCommand(workingSegment);
    if (!cmd) {
      ignoredSegments.push(workingSegment);
      continue;
    }

    const resolution = matchVoiceCommandToStock(cmd, items, [], {
      includeOutOfStock: options.includeOutOfStock ?? false,
      maxAlternatives: options.maxAlternatives ?? 2,
      learnedAliases: options.learnedAliases,
    });

    if (resolution.bestMatch && resolution.bestMatch.score >= minScore) {
      events.push({
        type: 'item',
        match: resolution.bestMatch,
        command: cmd,
      });
    } else {
      ignoredSegments.push(workingSegment);
    }
  }

  return { events, ignoredSegments };
}
