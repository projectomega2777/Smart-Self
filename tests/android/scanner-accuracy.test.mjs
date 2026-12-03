import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDecodedCode, detectBarcodeSymbology } from '../../src/lib/barcode-lookup.ts';
import {
  parseSmartSelfOcrText,
  parsePurchaseBillLines,
} from '../../src/lib/ocr-parser.ts';

test('Symbology Detection - Correctly classifies barcode lengths and shapes', () => {
  assert.equal(detectBarcodeSymbology('8901030382345'), 'EAN-13');
  assert.equal(detectBarcodeSymbology('89012344'), 'EAN-8');
  assert.equal(detectBarcodeSymbology('012345678905'), 'UPC-A');
  assert.equal(detectBarcodeSymbology('123456'), 'UPC-E');
  assert.equal(detectBarcodeSymbology('BATCH-A109'), 'CODE-128');
  assert.equal(detectBarcodeSymbology(''), 'UNKNOWN');
});

test('Scanner Accuracy - Standard EAN-13 Catalog Match (Tata Salt)', () => {
  const result = analyzeDecodedCode('8901030382345', []);
  assert.equal(result.kind, 'catalog_match');
  assert.equal(result.rawCode, '8901030382345');
  assert.equal(result.symbology, 'EAN-13');
  assert.ok(result.item);
  assert.equal(result.item.name, 'Tata Salt (Iodized)');
  assert.equal(result.item.selling_price, 28);
  assert.equal(result.item.cost_price, 24);
  // Physical expiry must not be fabricated - must be verified by merchant
  assert.equal(result.item.expiry_date, '');
});

test('Scanner Accuracy - URL QR Code (Preserves Exact URL, Zero Fabricated Product Data)', () => {
  const url = 'https://Smart Self.app/store/promo?branch=1';
  const result = analyzeDecodedCode(url, []);
  assert.equal(result.kind, 'url_qr');
  assert.equal(result.rawCode, url);
  assert.equal(result.symbology, 'QR');
  assert.equal(result.item, undefined, 'URL QR must not generate a fabricated product item');
  assert.ok(result.note.includes('Web URL'));
});

test('Scanner Accuracy - Plain Text QR Code (Preserves Exact Raw Text, Zero Fabricated Product Data)', () => {
  const plainText = 'Invoice #4402 - Paid via GPay';
  const result = analyzeDecodedCode(plainText, []);
  assert.equal(result.kind, 'text_qr');
  assert.equal(result.rawCode, plainText);
  assert.equal(result.symbology, 'QR');
  assert.equal(result.item, undefined, 'Plain text QR must not generate a fabricated product item');
});

test('Scanner Accuracy - Unknown Barcode (NO Random Fabricated Products)', () => {
  const unknownCode = '7891029384756';
  const result = analyzeDecodedCode(unknownCode, []);
  assert.equal(result.kind, 'unknown_barcode');
  assert.equal(result.rawCode, unknownCode);
  assert.equal(result.symbology, 'EAN-13');
  assert.ok(result.item);
  // Verify ZERO fabricated information
  assert.equal(result.item.name, '', 'Unknown code must have blank name requiring manual entry');
  assert.equal(result.item.selling_price, 0, 'Unknown code must have 0 selling price');
  assert.equal(result.item.cost_price, 0, 'Unknown code must have 0 cost price');
  assert.equal(result.item.expiry_date, '', 'Unknown code must have blank expiry date');
  assert.equal(result.item.batch_number, unknownCode);
});

test('Scanner Accuracy - Unknown UPC-A Barcode (Zero Fabrication)', () => {
  const upcCode = '041234567892';
  const result = analyzeDecodedCode(upcCode, []);
  assert.equal(result.kind, 'unknown_barcode');
  assert.equal(result.rawCode, upcCode);
  assert.equal(result.symbology, 'UPC-A');
  assert.equal(result.item?.selling_price, 0);
  assert.equal(result.item?.name, '');
});

test('Scanner Accuracy - Unknown EAN-8 Barcode (Zero Fabrication)', () => {
  const ean8Code = '96385074';
  const result = analyzeDecodedCode(ean8Code, []);
  assert.equal(result.kind, 'unknown_barcode');
  assert.equal(result.rawCode, ean8Code);
  assert.equal(result.symbology, 'EAN-8');
  assert.equal(result.item?.selling_price, 0);
  assert.equal(result.item?.name, '');
});

test('Scanner Accuracy - Store Inventory Existing Item Match', () => {
  const existingInventory = [
    {
      id: 'inv-101',
      store_id: 'store-1',
      name: 'Madhur Sugar 5kg',
      category: 'Grains & Pulses',
      current_stock: 12,
      min_stock_threshold: 4,
      unit: 'pack',
      cost_price: 210,
      selling_price: 235,
      expiry_date: '2026-12-31',
      batch_number: '8901234567890',
    },
  ];

  const result = analyzeDecodedCode('8901234567890', existingInventory);
  assert.equal(result.kind, 'inventory_match');
  assert.ok(result.inventoryItem);
  assert.equal(result.inventoryItem.name, 'Madhur Sugar 5kg');
  assert.equal(result.inventoryItem.current_stock, 12);
});

test('Scanner Accuracy - UPI QR Code Parsing', () => {
  const upiPayload = 'upi://pay?pa=kirana@okhdfcbank&pn=Ramesh%20Kirana&am=250&cu=INR';
  const result = analyzeDecodedCode(upiPayload, []);
  assert.equal(result.kind, 'upi_qr');
  assert.ok(result.upi);
  assert.equal(result.upi.pa, 'kirana@okhdfcbank');
  assert.equal(result.upi.pn, 'Ramesh Kirana');
  assert.equal(result.upi.am, '250');
  assert.equal(result.item, undefined);
});

test('Scanner Accuracy - Malformed / Corrupted JSON Handling', () => {
  const malformedJson = '{ name: "Broken Item", price: 50 ';
  const result = analyzeDecodedCode(malformedJson, []);
  // Should gracefully classify as text_qr without crashing or fabricating
  assert.equal(result.kind, 'text_qr');
  assert.equal(result.rawCode, malformedJson.trim());
  assert.equal(result.item, undefined);
});

test('Scanner Accuracy - Empty or Whitespace Codes', () => {
  const emptyResult = analyzeDecodedCode('   ', []);
  assert.equal(emptyResult.kind, 'text_qr');
  assert.equal(emptyResult.item, undefined);
});

// ─── OCR parser: noisy labels, no invented fields ────────────────────────────

test('OCR Parser - Never invents expiry from MFD or bare dates', () => {
  const result = parseSmartSelfOcrText(
    `AMUL TAAZA
NET QUANTITY: 500 ml
MFD: 06/11/2026
MRP Rs. 28.00`
  );
  assert.equal(result.expiry_date, '', 'A manufacturing date must never become expiry');
  assert.equal(result.requires_manual_verification, true);
  assert.equal(result.raw_text?.includes('MFD: 06/11/2026'), true);
});

test('OCR Parser - Rejects impossible calendar dates', () => {
  const result = parseSmartSelfOcrText(
    'AMUL TAAZA\nEXP: 31/02/2026\nMRP Rs. 28.00'
  );
  assert.equal(result.expiry_date, '');
});

test('OCR Parser - Labelled and named-month expiry dates', () => {
  const named = parseSmartSelfOcrText(
    'BRITANNIA BROWN BREAD 400g\nUSE BY 12 NOV 2026\nMRP Rs. 50.00'
  );
  assert.equal(named.expiry_date, '2026-11-12');

  const precedence = parseSmartSelfOcrText(
    'BRITANNIA BROWN BREAD 400g\nMFD: 01/01/2026\nEXP: 15/03/2027\nMRP Rs. 50.00'
  );
  assert.equal(precedence.expiry_date, '2027-03-15');
});

test('OCR Parser - Printed MRP only, bill totals are ignored', () => {
  const totalOnly = parseSmartSelfOcrText('COOKING OIL\nTOTAL: ₹250.00');
  assert.equal(totalOnly.mrp, undefined, 'A bill total is not an MRP');

  const barePrice = parseSmartSelfOcrText(
    'COOKING OIL\nBEST BEFORE: 20/11/2026\n₹145.00'
  );
  assert.equal(barePrice.mrp, 145);
  assert.equal(
    barePrice.requires_manual_verification,
    true,
    'An unlabelled price must be confirmed by the shopkeeper'
  );
});

test('OCR Parser - Batch number and printed pack size', () => {
  const milk = parseSmartSelfOcrText(
    `AMUL TAAZA
NET QUANTITY: 500 ml
BATCH NO: MLK-8812
USE BY: 12/11/2026
MRP Rs. 28.00`
  );
  assert.equal(milk.batch_number, 'MLK-8812');
  assert.equal(milk.quantity, 500);
  assert.equal(milk.pack_size_unit, 'ml', 'Pack size keeps its printed unit');
  assert.equal(milk.unit, 'pack', 'Inventory unit stays a stockable unit');

  const oil = parseSmartSelfOcrText(
    'COOKING OIL\nNET CONTENTS: 1 Litre\nBEST BEFORE: 20/11/2026\nMRP Rs. 145.00'
  );
  assert.equal(oil.quantity, 1);
  assert.equal(oil.unit, 'L');
  assert.equal(oil.pack_size_unit, 'L');
});

test('OCR Parser - Preserves raw text and never fills empty input', () => {
  const raw = '   \n\n  ';
  const result = parseSmartSelfOcrText(raw);
  assert.equal(result.title, '');
  assert.equal(result.quantity, 0);
  assert.equal(result.unit, 'pcs');
  assert.equal(result.expiry_date, '');
  assert.equal(result.mrp, undefined);
  assert.equal(result.cost_price, undefined);
  assert.equal(result.raw_text, raw);
  assert.equal(result.requires_manual_verification, true);
});

test('OCR Parser - Rejects OCR-truncated numeric tokens instead of guessing', () => {
  const noisy = parseSmartSelfOcrText(
    'COOKING OIL\nNET QUANTITY: 5OO ml\nMRP Rs. 2O'
  );
  assert.equal(noisy.quantity, 0, '5OO must not silently become 5');
  assert.equal(noisy.mrp, undefined, '2O must not silently become 2');
  assert.equal(noisy.requires_manual_verification, true);
});

// ─── Purchase bill OCR: trailing columns vs numbers inside product names ─────

test('Purchase Bill OCR - Keeps sizes in product names, extracts trailing columns', () => {
  const items = parsePurchaseBillLines(
    `1. Maggi 2-Minute Noodles 70g 10 14 20
2. Hair Color Pack 10 pack 28 35
3. Amul Butter 100g 10 52
4. Tata Salt 1kg 20 22 28`
  );

  assert.equal(items.length, 4);

  assert.deepEqual(
    {
      name: items[0].name,
      quantity: items[0].quantity,
      unit: items[0].unit,
      cost: items[0].costPrice,
      sell: items[0].sellingPrice,
    },
    {
      name: 'Maggi 2-Minute Noodles 70g',
      quantity: 10,
      unit: 'pack',
      cost: 14,
      sell: 20,
    }
  );

  assert.deepEqual(
    {
      name: items[1].name,
      quantity: items[1].quantity,
      unit: items[1].unit,
      cost: items[1].costPrice,
      sell: items[1].sellingPrice,
    },
    {
      name: 'Hair Color Pack',
      quantity: 10,
      unit: 'pack',
      cost: 28,
      sell: 35,
    }
  );

  assert.equal(items[2].name, 'Amul Butter 100g');
  assert.equal(items[2].quantity, 10);
  assert.equal(items[2].costPrice, 52);
  assert.equal(items[2].sellingPrice, 0, 'Missing selling price is never invented');

  assert.equal(items[3].name, 'Tata Salt 1kg');
  assert.equal(items[3].quantity, 20);
  assert.equal(items[3].costPrice, 22);
  assert.equal(items[3].sellingPrice, 28);
});

test('Purchase Bill OCR - Ignores invoice headers and keeps labelled item lines', () => {
  const items = parsePurchaseBillLines(
    `DISTRIBUTOR TAX INVOICE
KIRANA SUPPLY WHOLESALE CORP
GSTIN: 27AABCK1234F1Z5
-----------------------------------------
ITEM: Surf Excel Easy Wash Detergent 1kg
QTY: 10 PACKS
BATCH: SRF-882
EXP: 25/08/2027
RATE: 115.00
MRP: 140.00
TOTAL: 1,150.00`
  );

  assert.equal(items.length, 1);
  assert.equal(items[0].name, 'Surf Excel Easy Wash Detergent 1kg');
  assert.equal(items[0].quantity, 1);
  assert.equal(items[0].unit, 'pack');
  assert.equal(items[0].costPrice, 0, 'Header rate must not become an item price');
  assert.equal(items[0].sellingPrice, 0);
});

test('Purchase Bill OCR - Currency-prefixed columns', () => {
  const items = parsePurchaseBillLines('Hair Color ₹10 ₹28 ₹35');
  assert.equal(items.length, 1);
  assert.equal(items[0].name, 'Hair Color');
  assert.equal(items[0].quantity, 10);
  assert.equal(items[0].costPrice, 28);
  assert.equal(items[0].sellingPrice, 35);
});

test('Purchase Bill OCR - Lines without numeric columns default safely', () => {
  const items = parsePurchaseBillLines('Parle-G Biscuits');
  assert.equal(items.length, 1);
  assert.equal(items[0].name, 'Parle-G Biscuits');
  assert.equal(items[0].quantity, 1);
  assert.equal(items[0].unit, 'pack');
  assert.equal(items[0].costPrice, 0);
  assert.equal(items[0].sellingPrice, 0);

  assert.deepEqual(parsePurchaseBillLines('TOTAL: 250\nGSTIN: 12345'), []);
});
