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
