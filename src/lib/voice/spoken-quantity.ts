/**
 * Spoken quantity parser.
 *
 * Converts a short recognition transcript such as
 *   "twenty five"
 *   "pachchees"
 *   "पच्चीस"
 *   "do sau pachas"
 *   "dedh kilo"
 * into a number (and, when present, a canonical unit).
 *
 * This parser is used only to pre-fill a numeric field. The user still sees
 * and confirms the value, so a conservative, deterministic parse is better
 * than guessing: when nothing parseable is found the caller must keep the
 * field unchanged and ask the user to repeat or type manually.
 */

export interface ParsedSpokenQuantity {
  quantity: number;
  unit?: string;
  /** True when the number came from explicit digits rather than words. */
  fromDigits: boolean;
}

const EN_NUMBERS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  thousand: 1000,
};

/**
 * Devanagari number words. Hindi numbers from 21-99 are irregular single
 * words; 100 and above are built from them (for example एक सौ पच्चीस).
 */
const HI_NUMBERS: Record<string, number> = {
  शून्य: 0,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पाँच: 5,
  पांच: 5,
  छह: 6,
  छः: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
  दस: 10,
  ग्यारह: 11,
  बारह: 12,
  तेरह: 13,
  चौदह: 14,
  पंद्रह: 15,
  पन्द्रह: 15,
  सोलह: 16,
  सत्रह: 17,
  अठारह: 18,
  उन्नीस: 19,
  बीस: 20,
  इक्कीस: 21,
  बाईस: 22,
  तेईस: 23,
  चौबीस: 24,
  पच्चीस: 25,
  छब्बीस: 26,
  सत्ताईस: 27,
  अट्ठाईस: 28,
  उनतीस: 29,
  तीस: 30,
  इकत्तीस: 31,
  इकतीस: 31,
  बत्तीस: 32,
  तैंतीस: 33,
  चौंतीस: 34,
  पैंतीस: 35,
  छत्तीस: 36,
  सैंतीस: 37,
  अड़तीस: 38,
  उनतालीस: 39,
  उनचालीस: 39,
  चालीस: 40,
  इकतालीस: 41,
  बयालीस: 42,
  तैंतालीस: 43,
  चवालीस: 44,
  पैंतालीस: 45,
  छियालीस: 46,
  सैंतालीस: 47,
  अड़तालीस: 48,
  उनचास: 49,
  पचास: 50,
  इक्यावन: 51,
  बावन: 52,
  तिरपन: 53,
  चौवन: 54,
  पचपन: 55,
  छप्पन: 56,
  सत्तावन: 57,
  अठावन: 58,
  उनसठ: 59,
  साठ: 60,
  इकसठ: 61,
  बासठ: 62,
  तिरसठ: 63,
  चौंसठ: 64,
  पैंसठ: 65,
  छियासठ: 66,
  सरसठ: 67,
  अड़सठ: 68,
  उनहत्तर: 69,
  सत्तर: 70,
  इकहत्तर: 71,
  बहत्तर: 72,
  तिहत्तर: 73,
  चौहत्तर: 74,
  पचहत्तर: 75,
  छिहत्तर: 76,
  सतहत्तर: 77,
  अठहत्तर: 78,
  उनासी: 79,
  अस्सी: 80,
  इक्यासी: 81,
  बयासी: 82,
  तिरासी: 83,
  चौरासी: 84,
  पचासी: 85,
  छियासी: 86,
  सतासी: 87,
  अठासी: 88,
  नवासी: 89,
  नब्बे: 90,
  इक्यानवे: 91,
  बानवे: 92,
  तिरानवे: 93,
  चौरानवे: 94,
  पचानवे: 95,
  छियानवे: 96,
  सत्तानवे: 97,
  अट्ठानवे: 98,
  निन्यानवे: 99,
  सौ: 100,
  हज़ार: 1000,
  हजार: 1000,
};

/**
 * Common Hinglish spellings. These are how the Indian-English recognizer
 * usually transcribes Hindi number words, and shopkeepers often type them
 * this way too.
 */
const HINGLISH_NUMBERS: Record<string, number> = {
  ek: 1,
  ik: 1,
  do: 2,
  teen: 3,
  tin: 3,
  chaar: 4,
  char: 4,
  panch: 5,
  paanch: 5,
  chhe: 6,
  che: 6,
  chah: 6,
  saat: 7,
  sat: 7,
  aath: 8,
  ath: 8,
  nau: 9,
  no: 9,
  das: 10,
  dus: 10,
  gyarah: 11,
  barah: 12,
  terah: 13,
  chaudah: 14,
  pandrah: 15,
  solah: 16,
  satrah: 17,
  atharah: 18,
  unnis: 19,
  bees: 20,
  bis: 20,
  pachees: 25,
  pachchees: 25,
  tees: 30,
  tis: 30,
  chalees: 40,
  chalish: 40,
  pachas: 50,
  pachaas: 50,
  saath: 60,
  sattar: 70,
  assi: 80,
  nabbe: 90,
  sau: 100,
  hazaar: 1000,
  hazar: 1000,
};

/**
 * Fractions a kirana shop actually speaks. `dedh` and `dhai` are extremely
 * common for kg quantities.
 */
const FRACTIONS: Record<string, number> = {
  aadha: 0.5,
  adha: 0.5,
  aadhi: 0.5,
  half: 0.5,
  dedh: 1.5,
  'डेढ़': 1.5,
  'डेढ': 1.5,
  dhai: 2.5,
  'ढाई': 2.5,
  'आधा': 0.5,
  'आधी': 0.5,
};

const UNIT_WORDS: Record<string, string> = {
  pcs: 'pcs',
  piece: 'pcs',
  pieces: 'pcs',
  'नग': 'pcs',
  'पीस': 'pcs',
  kilo: 'kg',
  kilos: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  kg: 'kg',
  'किलो': 'kg',
  'किलोग्राम': 'kg',
  gram: 'g',
  grams: 'g',
  gm: 'g',
  gms: 'g',
  g: 'g',
  'ग्राम': 'g',
  litre: 'L',
  liter: 'L',
  litres: 'L',
  liters: 'L',
  lit: 'L',
  ltr: 'L',
  ltrs: 'L',
  l: 'L',
  'लीटर': 'L',
  ml: 'ml',
  milliliter: 'ml',
  millilitre: 'ml',
  'मिलीलीटर': 'ml',
  packet: 'pack',
  packets: 'pack',
  pack: 'pack',
  pkt: 'pack',
  pkts: 'pack',
  'पैकेट': 'pack',
  bottle: 'bottle',
  bottles: 'bottle',
  btl: 'bottle',
  'बोतल': 'bottle',
  box: 'box',
  boxes: 'box',
  'डिब्बा': 'box',
  bag: 'bag',
  bags: 'bag',
  'बोरी': 'bag',
  pouch: 'pouch',
  pouches: 'pouch',
  'पाउच': 'pouch',
};

/** Connectors that make two nearby numbers ambiguous rather than additive. */
const AMBIGUOUS_CONNECTORS = new Set(['या', 'or', 'से', 'to']);
const ADDITIVE_CONNECTORS = new Set(['और', 'and']);

/** Common conversational filler words that may contain numbers but aren't billing commands. */
const CHATTER_WORDS = new Set([
  'bhaiyya', 'bhaiya', 'bhai', 'bhaisahab', 'bhaiyya',
  'ruko', 'ruk', 'wait', 'hello', 'hi', 'haan', 'hmm', 'ji', 'theek', 'hai',
  'achha', 'accha', 'ok', 'okay', 'thik', 'chal', 'chalo', 'sun', 'suno',
  'ek', 'minute', 'minit', 'second', 'sec', 'zara', 'jara', 'please', 'pls',
  'kya', 'kyun', 'kyon', 'kaise', 'kahan', 'kab', 'kon', 'kaun',
  'mummy', 'papa', 'beta', 'beti', 'baba', 'dada', 'dadi',
  'arre', 'arey', 'accha', 'vah', 'wah', 'o', 'oh', 'ah', 'uh',
]);

/**
 * Recognizable quantity modifiers the parser does not model. Seeing one must
 * produce null rather than silently dropping it and returning the bare number
 * (for example "सवा दो किलो" must not become 2 kg).
 */
const UNSUPPORTED_QUANTITY_WORDS = new Set([
  'सवा',
  'सवाया',
  'पौने',
  'पौन',
  'साढ़े',
  'साढ़ा',
  'दर्जन',
  'जोड़ी',
  'लाख',
  'करोड़',
  'अरब',
  'खरब',
  'sava',
  'sawa',
  'paune',
  'pavne',
  'sadhe',
  'saadhe',
  'darzan',
  'darjan',
  'dozen',
  'lakh',
  'lac',
  'crore',
  'crores',
]);

function lookup(
  dictionary: Record<string, number | string>,
  token: string
): number | string | undefined {
  return Object.prototype.hasOwnProperty.call(dictionary, token)
    ? dictionary[token]
    : undefined;
}

function numberWordValue(token: string): number | undefined {
  const value =
    lookup(EN_NUMBERS, token) ??
    lookup(HI_NUMBERS, token) ??
    lookup(HINGLISH_NUMBERS, token);
  return typeof value === 'number' ? value : undefined;
}

function isNumberPart(token: string): boolean {
  return (
    numberWordValue(token) !== undefined ||
    typeof lookup(FRACTIONS, token) === 'number'
  );
}

function isKnownWord(token: string): boolean {
  return (
    isNumberPart(token) ||
    typeof lookup(UNIT_WORDS, token) === 'string'
  );
}

/** Convert Devanagari digits (०-९) to ASCII digits. */
function normalizeDigits(text: string): string {
  return text.replace(/[०-९]/g, (digit) =>
    String(digit.charCodeAt(0) - 0x0966)
  );
}

function normalize(text: string): string {
  return normalizeDigits(text)
    .replace(/[₹,]/g, ' ')
    .replace(/[।!?;:()"'“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): string[] {
  return normalize(text)
    .toLowerCase()
    .split(' ')
    .map((token) => token.replace(/^[^\w\u0900-\u097F]+|[^\w\u0900-\u097F]+$/g, ''))
    .filter(Boolean);
}

/**
 * Rejoin words that the recognizer split apart, for example "उन तालीस" or
 * "कि लो". Only exact dictionary joins are accepted, never fuzzy guesses.
 */
function mergeFragments(tokens: string[]): string[] {
  const merged: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    let current = tokens[index];
    while (index + 1 < tokens.length) {
      const combined = current + tokens[index + 1];
      const devanagari = /[\u0900-\u097F]/.test(combined);
      if (devanagari && isKnownWord(combined)) {
        current = combined;
        index += 1;
      } else {
        break;
      }
    }
    merged.push(current);
  }
  return merged;
}

/**
 * Split a joined Devanagari compound such as "एकसौ" or "दोसौपचास" back into
 * dictionary words. Returns null when the whole token cannot be covered.
 */
function splitJoinedNumber(token: string): string[] | null {
  if (!/[\u0900-\u097F]/.test(token)) return null;
  if (isNumberPart(token)) return [token];

  const memo = new Map<string, string[] | null>();
  const solve = (word: string): string[] | null => {
    if (word === '') return [];
    if (memo.has(word)) return memo.get(word) ?? null;

    let result: string[] | null = null;
    for (let end = 1; end <= word.length; end += 1) {
      const head = word.slice(0, end);
      if (!isNumberPart(head)) continue;
      const rest = solve(word.slice(end));
      if (rest !== null) {
        result = [head, ...rest];
        break;
      }
    }

    memo.set(word, result);
    return result;
  };

  const parts = solve(token);
  return parts && parts.length > 1 ? parts : null;
}

function prepareTokens(text: string): string[] {
  const expanded: string[] = [];
  for (const token of mergeFragments(tokenize(text))) {
    const parts = splitJoinedNumber(token);
    if (parts) expanded.push(...parts);
    else expanded.push(token);
  }
  return expanded;
}

/**
 * Reject mentally-ambiguous phrases such as "दो या तीन" instead of turning
 * them into 5. "दो सौ और पचास" stays valid because 100 is present.
 */
function hasAmbiguousConnector(tokens: string[]): boolean {
  const numberIndices = tokens
    .map((token, index) => (isNumberPart(token) ? index : -1))
    .filter((index) => index >= 0);

  if (numberIndices.length < 2) return false;

  const hasScale = tokens.some((token) => (numberWordValue(token) ?? 0) >= 100);

  for (let position = 1; position < numberIndices.length; position += 1) {
    const between = tokens.slice(
      numberIndices[position - 1] + 1,
      numberIndices[position]
    );
    if (between.some((token) => AMBIGUOUS_CONNECTORS.has(token))) return true;
    if (between.some((token) => lookup(UNIT_WORDS, token) !== undefined)) {
      return true;
    }
    if (
      !hasScale &&
      between.some((token) => ADDITIVE_CONNECTORS.has(token))
    ) {
      return true;
    }
  }

  return false;
}

function parseWordNumber(tokens: string[]): number | null {
  let total = 0;
  let current = 0;
  let matched = false;

  for (const raw of tokens) {
    const token = raw.replace(/\.$/, '');
    const value = numberWordValue(token);

    if (value === undefined) continue;
    matched = true;

    if (value === 100) {
      // "एक सौ" -> 100, "दो सौ" -> 200, "सौ" -> 100.
      current = (current || 1) * 100;
    } else if (value >= 1000) {
      // "दो हज़ार पाँच सौ" -> 2000 + 500.
      total += (current || 1) * value;
      current = 0;
    } else {
      current += value;
    }
  }

  if (!matched) return null;
  return total + current;
}

/**
 * Parse a spoken quantity.
 *
 * Digit input wins ("25 packet") because it is unambiguous. Word numbers are
 * only accepted when they appear in a known dictionary, so an unrelated
 * sentence yields null instead of a fabricated quantity.
 */
export function parseSpokenQuantity(
  transcript: string
): ParsedSpokenQuantity | null {
  const text = normalize(transcript);
  if (!text) return null;

  // Explicit digits: use the first numeric token. Devanagari digits were
  // already normalized to ASCII above.
  const digitMatch = text.match(/\d+(?:\.\d+)?/);
  if (digitMatch) {
    const quantity = Number(digitMatch[0]);
    if (!Number.isFinite(quantity)) return null;
    return { quantity, unit: detectUnit(transcript), fromDigits: true };
  }

  const tokens = prepareTokens(text);

  if (tokens.some((token) => UNSUPPORTED_QUANTITY_WORDS.has(token))) {
    return null;
  }
  if (hasAmbiguousConnector(tokens)) return null;

  // Fractions first ("dedh kilo", "ढाई किलो").
  for (const token of tokens) {
    const fraction = lookup(FRACTIONS, token);
    if (typeof fraction === 'number') {
      return { quantity: fraction, unit: detectUnit(transcript), fromDigits: false };
    }
  }

  // "one point five"
  const pointIndex = tokens.indexOf('point');
  if (pointIndex > 0 && tokens[pointIndex + 1]) {
    const whole = parseWordNumber(tokens.slice(0, pointIndex));
    const decimalDigits = tokens
      .slice(pointIndex + 1)
      .map((token) => numberWordValue(token))
      .filter((value): value is number => value !== undefined && value < 10);

    if (whole !== null && decimalDigits.length > 0) {
      const decimal = Number(`0.${decimalDigits.join('')}`);
      return {
        quantity: whole + decimal,
        unit: detectUnit(transcript),
        fromDigits: false,
      };
    }
  }

  const quantity = parseWordNumber(tokens);
  if (quantity === null || quantity <= 0) return null;

  return { quantity, unit: detectUnit(transcript), fromDigits: false };
}

/**
 * Detect a spoken unit word. Returns the app's canonical unit code.
 */
export function detectUnit(transcript: string): string | undefined {
  for (const token of prepareTokens(transcript)) {
    const unit = lookup(UNIT_WORDS, token);
    if (typeof unit === 'string') return unit;
  }
  return undefined;
}

/**
 * Parse a spoken quantity with explicit support for multi-item commands.
 * Returns an array of quantities found, each with its associated unit.
 * Used for multi-item billing commands like "2 kg atta aur 1 lit dudh".
 */
export function parseSpokenQuantities(
  transcript: string
): Array<ParsedSpokenQuantity & { productQuery: string }> {
  const text = normalize(transcript);
  if (!text) return [];

  // Split on conjunctions
  const segments = text
    .split(/(?:^|\s)(?:aur|and|tatha|phir|और)(?=\s|$)/gi)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: Array<ParsedSpokenQuantity & { productQuery: string }> = [];

  for (const segment of segments) {
    const quantity = parseSpokenQuantity(segment);
    if (quantity) {
      // Extract product query by removing quantity and unit tokens
      const tokens = prepareTokens(segment);
      const productTokens = tokens.filter((token) => {
        const isQty = /^\d+(?:\.\d+)?$/.test(token);
        const isNumWord = numberWordValue(token) !== undefined;
        const isFraction = typeof lookup(FRACTIONS, token) === 'number';
        const isUnit = typeof lookup(UNIT_WORDS, token) === 'string';
        return !isQty && !isNumWord && !isFraction && !isUnit;
      });
      results.push({
        ...quantity,
        productQuery: productTokens.join(' ').trim(),
      });
    }
  }

  return results;
}

/**
 * Detect if a transcript likely contains a valid billing command.
 * Used for quick validation before full parsing.
 */
export function isLikelyBillingCommand(transcript: string): boolean {
  const text = normalize(transcript).toLowerCase();
  if (!text) return false;

  // Quick check for known chatter patterns that contain numbers but aren't billing commands
  // Using simple string includes for reliability
  const CHATTER_PHRASES = [
    'bhaiyya ruko ek minute',
    'bhaiyya ruko',
    'ruko ek minute',
    'ek minute',
    'hello how are you',
    'theek hai ji',
    'theek hai',
  ];
  if (CHATTER_PHRASES.some((phrase) => text.includes(phrase))) {
    return false;
  }

  // Must have at least one number word, digit, or fraction
  const tokens = tokenize(text);
  const hasNumber = tokens.some(
    (t) =>
      numberWordValue(t) !== undefined ||
      typeof lookup(FRACTIONS, t) === 'number' ||
      /^\d+(?:\.\d+)?$/.test(t)
  );
  if (!hasNumber) return false;

  // Must have at least one unit word or common product indicator
  const hasUnitOrProduct = tokens.some(
    (t) =>
      typeof lookup(UNIT_WORDS, t) === 'string' ||
      COMMON_PRODUCT_INDICATORS.has(t)
  );

  return hasUnitOrProduct;
}

// Common product name indicators that suggest a billing command
const COMMON_PRODUCT_INDICATORS = new Set([
  'milk', 'dudh', 'duudh', 'doodh', 'दूध',
  'atta', 'aata', 'आटा',
  'cheeni', 'chini', 'चीनी', 'shakkar',
  'tel', 'तेल',
  'namak', 'नमक',
  'chawal', 'चावल',
  'dal', 'daal', 'दाल',
  'sabun', 'साबुन',
  'surf', 'सर्फ',
  'chai', 'चाय',
  'coffee', 'कॉफी',
  'bread', 'pav', 'पाव',
  'anda', 'ande', 'अंडा',
  'biscuit', 'बिस्कुट',
  'maggi', 'maggie', 'मैगी',
  'rice', 'chawal',
  'sugar', 'cheeni',
  'oil', 'tel',
  'salt', 'namak',
  'butter', 'makkhan', 'मक्खन',
  'ghee', 'घी',
  'paneer', 'पनीर',
]);
