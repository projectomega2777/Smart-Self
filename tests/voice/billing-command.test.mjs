/**
 * Voice billing command parser & stock matcher tests.
 *
 * Run with:
 *   node --experimental-strip-types --test tests/voice/billing-command.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVoiceBillingCommand,
  matchVoiceCommandToStock,
  inferItemPackInfo,
  searchStockByDemand,
  splitVoiceBillingCommands,
  parseVoiceBillingAction,
} from '../../src/lib/voice/billing-command.ts';

function makeItem(overrides) {
  return {
    id: 'item-1',
    store_id: 'store-1',
    name: '1 lit milk',
    category: 'Dairy & Bakery',
    current_stock: 10,
    min_stock_threshold: 2,
    unit: 'pack',
    cost_price: 50,
    selling_price: 60,
    expiry_date: '2027-01-01',
    ...overrides,
  };
}

test('parses English, Hinglish, and Hindi billing commands', () => {
  const c1 = parseVoiceBillingCommand('3 lit milk');
  assert.equal(c1?.quantity, 3);
  assert.equal(c1?.unit, 'L');
  assert.equal(c1?.productQuery, 'milk');

  const c2 = parseVoiceBillingCommand('3 lit duudh');
  assert.equal(c2?.quantity, 3);
  assert.equal(c2?.unit, 'L');
  assert.equal(c2?.productQuery, 'duudh');

  const c3 = parseVoiceBillingCommand('add 2 lit dudh to bill');
  assert.equal(c3?.quantity, 2);
  assert.equal(c3?.unit, 'L');
  assert.equal(c3?.productQuery, 'dudh');

  const c4 = parseVoiceBillingCommand('तीन लीटर दूध');
  assert.equal(c4?.quantity, 3);
  assert.equal(c4?.unit, 'L');
  assert.equal(c4?.productQuery, 'दूध');

  const c5 = parseVoiceBillingCommand('500ml sugar');
  assert.equal(c5?.quantity, 500);
  assert.equal(c5?.unit, 'ml');
  assert.equal(c5?.productQuery, 'sugar');
});

test('selects closest pack size and computes quantity for milk/dudh/duudh', () => {
  const stock = [
    makeItem({ id: 'milk-500', name: 'Amul Taaza Milk 500ml', current_stock: 10, selling_price: 28 }),
    makeItem({ id: 'milk-1l', name: '1 lit milk', current_stock: 10, selling_price: 56 }),
    makeItem({ id: 'bread', name: 'Brown Bread 400g', current_stock: 5, selling_price: 45 }),
  ];

  // "2 lit dudh" -> 1 lit milk, quantity = 2
  const cmd2 = parseVoiceBillingCommand('2 lit dudh');
  const res2 = matchVoiceCommandToStock(cmd2, stock);
  assert.equal(res2.bestMatch?.item.id, 'milk-1l');
  assert.equal(res2.bestMatch?.quantity, 2);
  assert.equal(res2.bestMatch?.unit, 'pack');
  assert.equal(res2.bestMatch?.hasEnoughStock, true);

  // "3 lit duudh" -> 1 lit milk, quantity = 3
  const cmd3 = parseVoiceBillingCommand('3 lit duudh');
  const res3 = matchVoiceCommandToStock(cmd3, stock);
  assert.equal(res3.bestMatch?.item.id, 'milk-1l');
  assert.equal(res3.bestMatch?.quantity, 3);

  // "500 ml milk" -> Amul Taaza Milk 500ml, quantity = 1
  const cmd500 = parseVoiceBillingCommand('500 ml milk');
  const res500 = matchVoiceCommandToStock(cmd500, stock);
  assert.equal(res500.bestMatch?.item.id, 'milk-500');
  assert.equal(res500.bestMatch?.quantity, 1);
});

test('converts requested litres into multiple 0.5L / half-lit / 500ml packs', () => {
  const stock500 = [
    makeItem({ id: 'milk-500', name: 'Amul Taaza Toned Milk 500ml', current_stock: 6 }),
  ];

  const cmd = parseVoiceBillingCommand('1 lit milk');
  const res500 = matchVoiceCommandToStock(cmd, stock500);
  assert.equal(res500.bestMatch?.item.id, 'milk-500');
  assert.equal(res500.bestMatch?.quantity, 2);
  assert.equal(res500.bestMatch?.hasEnoughStock, true);

  const stock05 = [
    makeItem({ id: 'milk-05', name: '0.5 lit milk', current_stock: 6 }),
  ];
  const res05 = matchVoiceCommandToStock(parseVoiceBillingCommand('1 lit dudh'), stock05);
  assert.equal(res05.bestMatch?.item.id, 'milk-05');
  assert.equal(res05.bestMatch?.quantity, 2);
  assert.equal(res05.bestMatch?.hasEnoughStock, true);

  const stockHalf = [
    makeItem({ id: 'milk-half', name: 'half lit milk', current_stock: 6 }),
  ];
  const resHalf = matchVoiceCommandToStock(cmd, stockHalf);
  assert.equal(resHalf.bestMatch?.item.id, 'milk-half');
  assert.equal(resHalf.bestMatch?.quantity, 2);
  assert.equal(resHalf.bestMatch?.hasEnoughStock, true);
});

test('handles bulk items and Hindi/Hinglish product synonyms', () => {
  const stock = [
    makeItem({
      id: 'atta-1kg',
      name: 'Aashirvaad Wheat Flour 1kg',
      category: 'Grains & Flour',
      current_stock: 10,
      unit: 'pack',
    }),
    makeItem({
      id: 'sugar-bulk',
      name: 'Loose Sugar',
      category: 'Spices & Staples',
      current_stock: 25,
      current_stock_base: 25000,
      unit: 'kg',
      base_unit: 'g',
      stock_unit_factor: 1000,
    }),
  ];

  const attaCmd = parseVoiceBillingCommand('do kilo aata');
  const attaRes = matchVoiceCommandToStock(attaCmd, stock);
  assert.equal(attaRes.bestMatch?.item.id, 'atta-1kg');
  assert.equal(attaRes.bestMatch?.quantity, 2);

  const sugarCmd = parseVoiceBillingCommand('aadha kilo cheeni');
  const sugarRes = matchVoiceCommandToStock(sugarCmd, stock);
  assert.equal(sugarRes.bestMatch?.item.id, 'sugar-bulk');
  assert.equal(sugarRes.bestMatch?.quantity, 0.5);
  assert.equal(sugarRes.bestMatch?.unit, 'kg');
});

test('skips out-of-stock items and flags insufficient stock after cart deduction', () => {
  const stock = [
    makeItem({ id: 'milk-oos', name: '1 lit milk', current_stock: 0 }),
    makeItem({ id: 'milk-low', name: 'Mother Dairy Milk 1L', current_stock: 3 }),
  ];

  const cmd = parseVoiceBillingCommand('3 lit milk');
  // 1 already in cart -> only 2 remaining -> insufficient for 3
  const res = matchVoiceCommandToStock(cmd, stock, [
    { itemId: 'milk-low', quantityBase: 1 },
  ]);
  assert.equal(res.bestMatch?.item.id, 'milk-low');
  assert.equal(res.bestMatch?.availableInUnit, 2);
  assert.equal(res.bestMatch?.hasEnoughStock, false);
});

test('infers pack size from explicit pack_size_base or product name', () => {
  const explicit = inferItemPackInfo(
    makeItem({ pack_size_base: 1000, base_unit: 'ml', unit: 'pack' })
  );
  assert.deepEqual(explicit, {
    dimension: 'volume',
    baseUnit: 'ml',
    packSizeBase: 1000,
    isBulk: false,
  });

  const fromName = inferItemPackInfo(
    makeItem({ name: 'Amul Taaza 500ml', unit: 'pack' })
  );
  assert.deepEqual(fromName, {
    dimension: 'volume',
    baseUnit: 'ml',
    packSizeBase: 500,
    isBulk: false,
  });
});

test('returns null for commands without a product name or unrelated speech', () => {
  assert.equal(parseVoiceBillingCommand('3 lit'), null);
  assert.equal(parseVoiceBillingCommand(''), null);

  const cmd = parseVoiceBillingCommand('2 kg helicopter');
  const res = matchVoiceCommandToStock(cmd, [makeItem({ id: 'milk-1l', name: '1 lit milk' })]);
  assert.equal(res.bestMatch, null);
});

test('includes out-of-stock items when includeOutOfStock is true for stock-in', () => {
  const stock = [
    makeItem({ id: 'milk-oos', name: '1 lit milk', current_stock: 0 }),
    makeItem({ id: 'milk-500', name: 'Amul Taaza Milk 500ml', current_stock: 4 }),
  ];

  const cmd = parseVoiceBillingCommand('3 lit duudh');

  // Billing mode skips 0-stock items
  const billingRes = matchVoiceCommandToStock(cmd, stock);
  assert.equal(billingRes.bestMatch?.item.id, 'milk-500');
  assert.equal(billingRes.bestMatch?.quantity, 6);

  // Stock-in mode includes 0-stock items and picks the closest 1L match
  const stockInRes = matchVoiceCommandToStock(cmd, stock, [], {
    includeOutOfStock: true,
  });
  assert.equal(stockInRes.bestMatch?.item.id, 'milk-oos');
  assert.equal(stockInRes.bestMatch?.quantity, 3);
  assert.equal(stockInRes.bestMatch?.hasEnoughStock, true);
});

test('searchStockByDemand checks availability across all product categories', () => {
  const stock = [
    makeItem({ id: 'atta-5', name: 'Aashirvaad Atta 5kg', category: 'Grains & Flour', current_stock: 4 }),
    makeItem({ id: 'atta-1', name: 'Aashirvaad Atta 1kg', category: 'Grains & Flour', current_stock: 0 }),
    makeItem({ id: 'oil-1', name: 'Fortune Sunflower Oil 1L', category: 'Oils & Ghee', current_stock: 3, unit: 'bottle' }),
    makeItem({ id: 'maggi-1', name: 'Maggi Masala Noodles 70g', category: 'Snacks & Instant', current_stock: 20, unit: 'pack' }),
  ];

  // "5 kg aata" -> matches 5kg pack (available) and 1kg pack (out of stock)
  const attaCheck = searchStockByDemand('5 kg aata', stock);
  assert.equal(attaCheck.matches.length, 2);
  assert.equal(attaCheck.matches[0].item.id, 'atta-5');
  assert.equal(attaCheck.matches[0].quantity, 1);
  assert.equal(attaCheck.matches[0].hasEnoughStock, true);

  // "5 lit tel" -> partial stock (3 available, 5 needed)
  const oilCheck = searchStockByDemand('5 lit tel', stock);
  assert.equal(oilCheck.matches[0].item.id, 'oil-1');
  assert.equal(oilCheck.matches[0].quantity, 5);
  assert.equal(oilCheck.matches[0].availableInUnit, 3);
  assert.equal(oilCheck.matches[0].hasEnoughStock, false);

  // "maggi" -> bare product demand defaults to 1 pack, available
  const maggiCheck = searchStockByDemand('maggi', stock);
  assert.equal(maggiCheck.matches[0].item.id, 'maggi-1');
  assert.equal(maggiCheck.matches[0].quantity, 1);
  assert.equal(maggiCheck.matches[0].hasEnoughStock, true);
});

test('asks for quantity on "half lit milk" and adds 10 on "half lit milk 10" or "10 aadha lit milk"', () => {
  const stock = [
    makeItem({ id: 'milk-05', name: '0.5 lit milk', current_stock: 20 }),
    makeItem({ id: 'milk-1l', name: '1 lit milk', current_stock: 20 }),
  ];

  // "half lit milk" -> selects 0.5 lit milk and asks for quantity
  const onlyPackCmd = parseVoiceBillingCommand('half lit milk');
  const onlyPackRes = matchVoiceCommandToStock(onlyPackCmd, stock);
  assert.equal(onlyPackRes.bestMatch?.item.id, 'milk-05');
  assert.equal(onlyPackRes.bestMatch?.needsQuantityInput, true);

  // "half lit milk 10" -> selects 0.5 lit milk with quantity = 10
  const postQtyCmd = parseVoiceBillingCommand('half lit milk 10');
  const postQtyRes = matchVoiceCommandToStock(postQtyCmd, stock);
  assert.equal(postQtyRes.bestMatch?.item.id, 'milk-05');
  assert.equal(postQtyRes.bestMatch?.quantity, 10);
  assert.equal(postQtyRes.bestMatch?.needsQuantityInput, false);

  // "10 aadha lit dudh" -> selects 0.5 lit milk with quantity = 10
  const preQtyCmd = parseVoiceBillingCommand('10 aadha lit dudh');
  const preQtyRes = matchVoiceCommandToStock(preQtyCmd, stock);
  assert.equal(preQtyRes.bestMatch?.item.id, 'milk-05');
  assert.equal(preQtyRes.bestMatch?.quantity, 10);
  assert.equal(preQtyRes.bestMatch?.needsQuantityInput, false);
});

test('checks expiry and prefers non-expired stock during billing', () => {
  const stock = [
    makeItem({
      id: 'milk-expired',
      name: '0.5 lit milk',
      current_stock: 10,
      expiry_date: '2020-01-01',
    }),
    makeItem({
      id: 'milk-fresh',
      name: 'Amul Milk 500ml',
      current_stock: 10,
      expiry_date: '2030-01-01',
    }),
  ];

  const cmd = parseVoiceBillingCommand('half lit milk 4');
  const res = matchVoiceCommandToStock(cmd, stock);
  assert.equal(res.bestMatch?.item.id, 'milk-fresh');
  assert.equal(res.bestMatch?.isExpired, false);
  assert.equal(res.bestMatch?.quantity, 4);

  const expiredAlt = res.alternatives.find((a) => a.item.id === 'milk-expired');
  assert.equal(expiredAlt?.isExpired, true);
});

test('splitVoiceBillingCommands splits multi-item utterances and keeps non-empty segments', () => {
  assert.deepEqual(
    splitVoiceBillingCommands('2 kg atta aur 1 lit dudh aur 2 maggi'),
    ['2 kg atta', '1 lit dudh', '2 maggi']
  );
  assert.deepEqual(
    splitVoiceBillingCommands('1 kg rice and 2 soap, 500ml oil phir 1 bread tatha 2 eggs'),
    ['1 kg rice', '2 soap', '500ml oil', '1 bread', '2 eggs']
  );
  assert.deepEqual(
    splitVoiceBillingCommands('2 किलो आटा और 1 लीटर दूध'),
    ['2 किलो आटा', '1 लीटर दूध']
  );
  assert.deepEqual(splitVoiceBillingCommands('100'), ['100']);
  assert.deepEqual(splitVoiceBillingCommands('200 aur 50'), ['200', '50']);
  assert.deepEqual(splitVoiceBillingCommands('   '), []);
  assert.deepEqual(
    splitVoiceBillingCommands('2 kg atta, aur 1 lit dudh, '),
    ['2 kg atta', '1 lit dudh']
  );
});

test('parses rupee-based commands and computes quantities from selling_price', () => {
  const c1 = parseVoiceBillingCommand('50 rupaye ki cheeni');
  assert.equal(c1?.amountRupees, 50);
  assert.equal(c1?.productQuery, 'cheeni');
  assert.equal(c1?.hasExplicitQuantity, true);

  const c2 = parseVoiceBillingCommand('20 rs ka tel');
  assert.equal(c2?.amountRupees, 20);
  assert.equal(c2?.productQuery, 'tel');
  assert.equal(c2?.hasExplicitQuantity, true);

  const c3 = parseVoiceBillingCommand('₹100 rice');
  assert.equal(c3?.amountRupees, 100);
  assert.equal(c3?.productQuery, 'rice');
  assert.equal(c3?.hasExplicitQuantity, true);

  const c4 = parseVoiceBillingCommand('100 rupees sugar');
  assert.equal(c4?.amountRupees, 100);
  assert.equal(c4?.productQuery, 'sugar');
  assert.equal(c4?.hasExplicitQuantity, true);

  const c5 = parseVoiceBillingCommand('50 ka dudh');
  assert.equal(c5?.amountRupees, 50);
  assert.equal(c5?.productQuery, 'dudh');
  assert.equal(c5?.hasExplicitQuantity, true);

  const stock = [
    makeItem({
      id: 'sugar-bulk',
      name: 'Loose Sugar',
      unit: 'kg',
      base_unit: 'g',
      stock_unit_factor: 1000,
      current_stock: 20,
      current_stock_base: 20000,
      selling_price: 40,
    }),
    makeItem({
      id: 'maggi-pack',
      name: 'Maggi Noodles',
      unit: 'pack',
      current_stock: 30,
      selling_price: 10,
    }),
    makeItem({
      id: 'oil-bottle',
      name: 'Mustard Oil 1L',
      unit: 'bottle',
      current_stock: 10,
      selling_price: 160,
    }),
  ];

  // Bulk: ₹50 / ₹40 per kg = 1.25 kg
  const bulkRes = matchVoiceCommandToStock(c1, stock);
  assert.equal(bulkRes.bestMatch?.item.id, 'sugar-bulk');
  assert.equal(bulkRes.bestMatch?.quantity, 1.25);
  assert.equal(bulkRes.bestMatch?.unit, 'kg');
  assert.equal(bulkRes.bestMatch?.quantityBase, 1250);

  // Packaged exact integer: ₹30 / ₹10 per pack = 3 packs
  const maggiCmd = parseVoiceBillingCommand('30 rupaye ki maggi');
  const maggiRes = matchVoiceCommandToStock(maggiCmd, stock);
  assert.equal(maggiRes.bestMatch?.item.id, 'maggi-pack');
  assert.equal(maggiRes.bestMatch?.quantity, 3);
  assert.equal(maggiRes.bestMatch?.needsQuantityInput, false);

  // Packaged < 1: ₹20 / ₹160 per bottle = 0.13 (20/160 = 0.125 -> 0.13)
  const oilRes = matchVoiceCommandToStock(c2, stock);
  assert.equal(oilRes.bestMatch?.item.id, 'oil-bottle');
  assert.equal(oilRes.bestMatch?.quantity, 0.13);
});

test('parseVoiceBillingAction recognizes English, Hinglish, and Hindi actions', () => {
  assert.equal(parseVoiceBillingAction('undo'), 'undo');
  assert.equal(parseVoiceBillingAction('wapas lo'), 'undo');
  assert.equal(parseVoiceBillingAction('वापस लो'), 'undo');

  assert.equal(parseVoiceBillingAction('complete bill'), 'complete_bill');
  assert.equal(parseVoiceBillingAction('bill karo'), 'complete_bill');
  assert.equal(parseVoiceBillingAction('bill banao'), 'complete_bill');
  assert.equal(parseVoiceBillingAction('बिल करो'), 'complete_bill');

  assert.equal(parseVoiceBillingAction('cash'), 'set_cash');
  assert.equal(parseVoiceBillingAction('nakad'), 'set_cash');
  assert.equal(parseVoiceBillingAction('नकद'), 'set_cash');

  assert.equal(parseVoiceBillingAction('upi'), 'set_upi');
  assert.equal(parseVoiceBillingAction('qr'), 'set_upi');
  assert.equal(parseVoiceBillingAction('यूपीआई'), 'set_upi');

  assert.deepEqual(parseVoiceBillingAction('remove milk'), {
    type: 'remove_item',
    productQuery: 'milk',
  });
  assert.deepEqual(parseVoiceBillingAction('milk hatao'), {
    type: 'remove_item',
    productQuery: 'milk',
  });
  assert.deepEqual(parseVoiceBillingAction('दूध हटाओ'), {
    type: 'remove_item',
    productQuery: 'दूध',
  });

  // Normal item commands should return null
  assert.equal(parseVoiceBillingAction('2 kg atta'), null);
  assert.equal(parseVoiceBillingAction('50 rupaye ki cheeni'), null);
  assert.equal(parseVoiceBillingAction(''), null);
});

test('learnedAliases boosts preferred itemId by +1.5 in matchVoiceCommandToStock', () => {
  const stock = [
    makeItem({
      id: 'milk-amul',
      name: 'Amul Gold Milk 1L',
      current_stock: 10,
      selling_price: 66,
    }),
    makeItem({
      id: 'milk-mother',
      name: 'Mother Dairy Toned Milk 1L',
      current_stock: 10,
      selling_price: 54,
    }),
  ];

  const cmd = parseVoiceBillingCommand('1 lit milk');
  const withoutAlias = matchVoiceCommandToStock(cmd, stock);
  const defaultWinnerId = withoutAlias.bestMatch?.item.id;
  const otherId =
    defaultWinnerId === 'milk-amul' ? 'milk-mother' : 'milk-amul';

  const withAlias = matchVoiceCommandToStock(cmd, stock, [], {
    learnedAliases: { milk: otherId },
  });
  assert.equal(withAlias.bestMatch?.item.id, otherId);
});
