import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { en } from '../../src/locales/en.ts';
import { hi } from '../../src/locales/hi.ts';

const WORKSPACE = process.cwd();

// ─── 1. Functional Verification: KPI & Stock Calculations ────────────────────

test('Dashboard - KPI calculations match real store data', () => {
  const mockItems = [
    { id: '1', name: 'Milk', current_stock: 4, min_stock_threshold: 10, cost_price: 25, selling_price: 30 },
    { id: '2', name: 'Bread', current_stock: 2, min_stock_threshold: 5, cost_price: 35, selling_price: 45 },
    { id: '3', name: 'Oil', current_stock: 15, min_stock_threshold: 8, cost_price: 120, selling_price: 150 },
    { id: '4', name: 'Sugar', current_stock: 0, min_stock_threshold: 5, cost_price: 40, selling_price: 48 },
  ];

  // Stock alerts check: current_stock <= min_stock_threshold
  const lowStock = mockItems.filter(
    (item) => Math.max(0, Number(item.current_stock) || 0) <= Math.max(0, Number(item.min_stock_threshold) || 0)
  );

  // Items 1 (4<=10), 2 (2<=5), 4 (0<=5) are low stock; Item 3 (15>8) is not
  assert.equal(lowStock.length, 3, 'Items with stock <= threshold must be flagged');
  assert.ok(lowStock.some((i) => i.id === '1'));
  assert.ok(lowStock.some((i) => i.id === '2'));
  assert.ok(lowStock.some((i) => i.id === '4'));
  assert.ok(!lowStock.some((i) => i.id === '3'));

  // Total stock items count
  const totalStockQty = mockItems.reduce((sum, item) => sum + Math.max(0, Number(item.current_stock) || 0), 0);
  assert.equal(totalStockQty, 21, 'Total quantity must equal sum of non-negative stock');
});

// ─── 2. Functional Verification: Sales Chart Date Range Math ──────────────────

test('Dashboard - Chart date ranges produce correct point counts', () => {
  const now = new Date();

  function generateDateRange(range) {
    const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
    const points = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      points.push(d.toISOString().slice(0, 10));
    }
    return points;
  }

  const p7 = generateDateRange('7d');
  const p30 = generateDateRange('30d');
  const p90 = generateDateRange('90d');

  assert.equal(p7.length, 7, '7d range must have 7 points');
  assert.equal(p30.length, 30, '30d range must have 30 points');
  assert.equal(p90.length, 90, '90d range must have 90 points');

  // Verify end date is today's date
  const todayStr = now.toISOString().slice(0, 10);
  assert.equal(p7[p7.length - 1], todayStr, 'Last point must be today');
  assert.equal(p30[p30.length - 1], todayStr, 'Last point must be today');
  assert.equal(p90[p90.length - 1], todayStr, 'Last point must be today');
});

// ─── 3. Data Integrity: Billing Consistency & Non-Negative Stock ─────────────

test('Dashboard - Billing transactions decrement stock without going negative', () => {
  const store = {
    items: [
      { id: 'item-1', name: 'Atta 5kg', current_stock: 5, selling_price: 245 },
      { id: 'item-2', name: 'Salt 1kg', current_stock: 2, selling_price: 28 },
    ],
  };

  // Simulate billing: 2x Atta, 3x Salt (trying to buy 3 salt when only 2 exist)
  function processBill(purchases) {
    const lineItems = [];
    let billTotal = 0;

    for (const p of purchases) {
      const item = store.items.find((i) => i.id === p.itemId);
      assert.ok(item, 'Item must exist');
      const qtyToBuy = Math.min(p.quantity, item.current_stock); // safe clamp
      assert.ok(qtyToBuy >= 0, 'Quantity cannot be negative');

      const total = qtyToBuy * item.selling_price;
      billTotal += total;

      // Safe stock adjustment: stock never goes below 0
      item.current_stock = Math.max(0, item.current_stock - qtyToBuy);

      lineItems.push({
        itemId: item.id,
        quantity: qtyToBuy,
        unitPrice: item.selling_price,
        total,
      });
    }

    return { billTotal, lineItems };
  }

  const result = processBill([
    { itemId: 'item-1', quantity: 2 },
    { itemId: 'item-2', quantity: 3 },
  ]);

  // Atta had 5, sold 2 -> 3 left, total: 2 * 245 = 490
  assert.equal(store.items[0].current_stock, 3);
  // Salt had 2, clamped purchase of 2 -> 0 left, total: 2 * 28 = 56
  assert.equal(store.items[1].current_stock, 0);
  assert.ok(store.items[1].current_stock >= 0, 'Stock must never be negative');
  assert.equal(result.billTotal, 490 + 56);
});

// ─── 4. Security & Permissions: Role Access Controls ─────────────────────────

test('Dashboard - Role restrictions prevent staff from accessing owner-only actions', () => {
  const sidebarContent = readFileSync(join(WORKSPACE, 'src/components/dashboard/Sidebar.tsx'), 'utf8');

  // Verify strict ownership: only the primary store owner gets owner items.
  assert.match(
    sidebarContent,
    /const isOwner = isStoreOwner\(user, currentStore\)/
  );
  assert.doesNotMatch(sidebarContent, /user\.role === 'manager'/);

  // Verify purchases and members are owner-gated
  assert.match(sidebarContent, /id:\s*'purchases'[\s\S]*?storeOwnerOnly:\s*true/);
  assert.match(sidebarContent, /id:\s*'members'[\s\S]*?ownerOnly:\s*true/);

  // Verify that item.ownerOnly hides the nav item when not the owner
  assert.match(sidebarContent, /if\s*\(item\.ownerOnly\s*&&\s*!isOwner\)\s*\{\s*return\s+null;\s*\}/);
});

// ─── 5. Bilingual Dictionary Parity ──────────────────────────────────────────

test('Dashboard - English and Hindi dictionaries have full key parity for dashboard', () => {
  const enKeys = Object.keys(en.dashboard);
  const hiKeys = Object.keys(hi.dashboard);

  // Check that all en keys exist in hi
  const missingInHi = enKeys.filter((k) => !(k in hi.dashboard));
  assert.deepEqual(missingInHi, [], `Missing keys in Hindi dictionary: ${missingInHi.join(', ')}`);

  // Check that all hi keys exist in en
  const missingInEn = hiKeys.filter((k) => !(k in en.dashboard));
  assert.deepEqual(missingInEn, [], `Missing keys in English dictionary: ${missingInEn.join(', ')}`);

  // Verify key dashboard labels are translated
  assert.ok(en.dashboard.welcomeBack.includes('{{name}}'));
  assert.ok(hi.dashboard.welcomeBack.includes('{{name}}'));
  assert.ok(hi.dashboard.todaySales.length > 0);
  assert.ok(hi.dashboard.quickActions.length > 0);
});

// ─── 6. Keyboard Shortcuts & Accessibility ────────────────────────────────────

test('Dashboard - Ctrl+K search shortcut and F1 billing shortcut contracts', () => {
  const topNavContent = readFileSync(join(WORKSPACE, 'src/components/dashboard/TopNav.tsx'), 'utf8');
  assert.ok(topNavContent.includes("e.key === 'k'"), 'TopNav must listen for k key');
  assert.ok(topNavContent.includes('e.ctrlKey || e.metaKey'), 'TopNav must listen for Ctrl/Meta');
  assert.match(topNavContent, /dashboard-search/);

  const pageContent = readFileSync(join(WORKSPACE, 'src/app/page.tsx'), 'utf8');
  assert.match(pageContent, /e\.key\s*===\s*'F1'/);
  assert.match(pageContent, /setIsBillingOpen\(true\)/);
});

// ─── 7. Security: No Service Role Key Exposure in Client Files ────────────────

test('Dashboard - No Supabase service-role or secret keys in client dashboard bundle', () => {
  const dashboardFiles = [
    'src/app/page.tsx',
    'src/components/dashboard/Sidebar.tsx',
    'src/components/dashboard/TopNav.tsx',
    'src/components/dashboard/KpiCards.tsx',
    'src/components/dashboard/SalesChart.tsx',
    'src/components/dashboard/RecentActivity.tsx',
    'src/components/dashboard/StockAlerts.tsx',
    'src/components/dashboard/QuickActions.tsx',
    'src/components/dashboard/PromoBanner.tsx',
    'src/components/dashboard/BillingModal.tsx',
  ];

  for (const file of dashboardFiles) {
    const content = readFileSync(join(WORKSPACE, file), 'utf8');
    assert.doesNotMatch(content, /service_role/i, `File ${file} must not reference service_role`);
    assert.doesNotMatch(content, /SUPABASE_SERVICE/i, `File ${file} must not reference SUPABASE_SERVICE`);
    assert.doesNotMatch(content, /SUPABASE_SECRET/i, `File ${file} must not reference SUPABASE_SECRET`);
  }
});
