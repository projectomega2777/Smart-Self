import test from 'node:test';
import assert from 'node:assert/strict';

function calculateFinancialMetrics(items) {
  let totalWholesaleValuation = 0;
  let totalRetailValuation = 0;
  let capitalAtRisk7d = 0;
  let capitalAtRisk15d = 0;
  let deadStockValue = 0;
  let lowStockItemsCount = 0;
  let outOfStockCount = 0;

  items.forEach((item) => {
    const stock = Math.max(0, Number(item.current_stock) || 0);
    const cost = Math.max(0, Number(item.cost_price) || 0);
    const selling = Math.max(0, Number(item.selling_price) || 0);
    const wholesale = cost * stock;
    const retail = selling * stock;
    totalWholesaleValuation += wholesale;
    totalRetailValuation += retail;

    const days = item.daysUntilExpiry ?? 30;
    if (days < 7 && stock > 0) {
      capitalAtRisk7d += wholesale;
    } else if (days < 15 && stock > 0) {
      capitalAtRisk15d += wholesale;
    }

    const minThreshold = Math.max(0, Number(item.min_stock_threshold) || 0);
    if (stock > minThreshold * 2) {
      deadStockValue += wholesale;
    }

    if (stock <= 0) {
      outOfStockCount++;
    } else if (stock <= minThreshold) {
      lowStockItemsCount++;
    }
  });

  const grossMargin =
    totalRetailValuation > 0
      ? Math.round(((totalRetailValuation - totalWholesaleValuation) / totalRetailValuation) * 100)
      : 0;

  return {
    totalWholesaleValuation,
    totalRetailValuation,
    capitalAtRisk7d,
    capitalAtRisk15d,
    deadStockValue,
    lowStockItemsCount,
    outOfStockCount,
    grossMargin,
  };
}

test('Financial Calculations - Standard Wholesale & Retail Realization', () => {
  const items = [
    { name: 'Tata Salt', cost_price: 24, selling_price: 28, current_stock: 50, min_stock_threshold: 10, daysUntilExpiry: 90 },
    { name: 'Sugar 5kg', cost_price: 200, selling_price: 240, current_stock: 20, min_stock_threshold: 5, daysUntilExpiry: 120 },
  ];

  const m = calculateFinancialMetrics(items);
  // Tata Salt: 24 * 50 = 1200 wholesale, 28 * 50 = 1400 retail
  // Sugar: 200 * 20 = 4000 wholesale, 240 * 20 = 4800 retail
  assert.equal(m.totalWholesaleValuation, 5200);
  assert.equal(m.totalRetailValuation, 6200);
  // Gross margin: (6200 - 5200) / 6200 = 1000 / 6200 = 16.129% -> 16%
  assert.equal(m.grossMargin, 16);
});

test('Financial Calculations - Dead Stock Identification (> 2x min threshold)', () => {
  const items = [
    // min is 5, 2x min is 10. stock is 25 (> 10) -> dead stock
    { name: 'Slow Moving Masala', cost_price: 50, selling_price: 60, current_stock: 25, min_stock_threshold: 5, daysUntilExpiry: 60 },
    // min is 10, 2x min is 20. stock is 15 (<= 20) -> not dead stock
    { name: 'Fast Moving Soap', cost_price: 30, selling_price: 40, current_stock: 15, min_stock_threshold: 10, daysUntilExpiry: 60 },
  ];

  const m = calculateFinancialMetrics(items);
  assert.equal(m.deadStockValue, 50 * 25); // 1250
});

test('Financial Calculations - Capital at Risk for Expiring Stock (< 7d and < 15d)', () => {
  const items = [
    { name: 'Milk Packets', cost_price: 28, selling_price: 33, current_stock: 10, min_stock_threshold: 2, daysUntilExpiry: 2 },
    { name: 'Bread Loaves', cost_price: 20, selling_price: 25, current_stock: 8, min_stock_threshold: 2, daysUntilExpiry: 10 },
    { name: 'Biscuits', cost_price: 15, selling_price: 20, current_stock: 20, min_stock_threshold: 5, daysUntilExpiry: 45 },
  ];

  const m = calculateFinancialMetrics(items);
  // Milk: 28 * 10 = 280 (days < 7)
  assert.equal(m.capitalAtRisk7d, 280);
  // Bread: 20 * 8 = 160 (7 <= days < 15)
  assert.equal(m.capitalAtRisk15d, 160);
});

test('Financial Calculations - Zero Stock and Empty Inventory Handling', () => {
  const emptyMetrics = calculateFinancialMetrics([]);
  assert.equal(emptyMetrics.totalWholesaleValuation, 0);
  assert.equal(emptyMetrics.totalRetailValuation, 0);
  assert.equal(emptyMetrics.grossMargin, 0, 'Empty inventory must report 0% gross margin, never fallback fake value');
  assert.equal(emptyMetrics.outOfStockCount, 0);
  assert.equal(emptyMetrics.lowStockItemsCount, 0);
});

test('Financial Calculations - Negative Inputs & Malformed Data Sanitization', () => {
  const malformedItems = [
    { name: 'Erroneous SKU', cost_price: -50, selling_price: -60, current_stock: -10, min_stock_threshold: -5, daysUntilExpiry: 30 },
    { name: 'NaN SKU', cost_price: 'invalid', selling_price: null, current_stock: undefined, min_stock_threshold: NaN, daysUntilExpiry: 30 },
  ];

  const m = calculateFinancialMetrics(malformedItems);
  assert.equal(m.totalWholesaleValuation, 0);
  assert.equal(m.totalRetailValuation, 0);
  assert.equal(m.grossMargin, 0);
  assert.equal(m.outOfStockCount, 2);
});
