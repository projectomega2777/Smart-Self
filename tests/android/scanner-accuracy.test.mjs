import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDecodedCode, detectBarcodeSymbology } from '../../src/lib/barcode-lookup.ts';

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
  const url = 'https://kiranaassist.app/store/promo?branch=1';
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
