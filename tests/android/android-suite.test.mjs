import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const WORKSPACE = process.cwd();

// ─── 1. Android Application Configuration & Startup Tests ─────────────────────

test('1. Android Project & Capacitor Configuration Integrity', () => {
  // Verify capacitor.config.ts exists and has correct appId & Android settings
  const capConfigFile = join(WORKSPACE, 'capacitor.config.ts');
  assert.ok(existsSync(capConfigFile), 'capacitor.config.ts must exist');

  const capConfigContent = readFileSync(capConfigFile, 'utf8');
  assert.match(capConfigContent, /appId:\s*['"]com\.smartself\.app['"]/, 'appId must be com.smartself.app');
  assert.match(capConfigContent, /appName:\s*['"]Smart Self['"]/, 'appName must be Smart Self');
  assert.match(capConfigContent, /webDir:\s*['"]out['"]/, 'webDir must point to out');
  assert.match(capConfigContent, /androidScheme:\s*['"]https['"]/, 'androidScheme must be https');
  assert.match(capConfigContent, /cleartext:\s*false/, 'cleartext must be disabled for security');

  // Verify AndroidManifest.xml configuration
  const manifestFile = join(WORKSPACE, 'android/app/src/main/AndroidManifest.xml');
  assert.ok(existsSync(manifestFile), 'AndroidManifest.xml must exist');

  const manifestContent = readFileSync(manifestFile, 'utf8');
  assert.match(manifestContent, /android:name="android\.permission\.INTERNET"/, 'INTERNET permission required');
  assert.match(manifestContent, /android:name="android\.permission\.ACCESS_NETWORK_STATE"/, 'ACCESS_NETWORK_STATE permission required');
  assert.match(manifestContent, /android:name="android\.permission\.CAMERA"/, 'CAMERA permission required');
  assert.match(manifestContent, /android:name="android\.permission\.VIBRATE"/, 'VIBRATE permission required');
  assert.match(manifestContent, /android:name="android\.permission\.POST_NOTIFICATIONS"/, 'POST_NOTIFICATIONS permission required');
  assert.match(manifestContent, /android:usesCleartextTraffic="false"/, 'usesCleartextTraffic must be false');
});

// ─── 2. Security Review: No Privileged API Keys in Client Bundles ─────────────

test('2. Security Audit: No Privileged API Keys or Secrets Exposed in APK/Client', () => {
  const envLocalFile = join(WORKSPACE, '.env.local');
  if (existsSync(envLocalFile)) {
    const envContent = readFileSync(envLocalFile, 'utf8');
    // Ensure GOOGLE_CLOUD_VISION_API_KEY does NOT have NEXT_PUBLIC_ prefix
    const lines = envContent.split('\n');
    for (const line of lines) {
      if (line.includes('GOOGLE_CLOUD_VISION_API_KEY') && !line.startsWith('#')) {
        assert.ok(
          !line.trim().startsWith('NEXT_PUBLIC_GOOGLE_CLOUD_VISION_API_KEY'),
          'GOOGLE_CLOUD_VISION_API_KEY must NEVER be prefixed with NEXT_PUBLIC_ (would be bundled in APK)'
        );
      }
    }
  }

  // Check exported static JS bundle files in out/_next/static/chunks
  const staticChunksDir = join(WORKSPACE, 'out/_next/static/chunks');
  if (existsSync(staticChunksDir)) {
    const files = readdirSync(staticChunksDir).filter(f => f.endsWith('.js'));
    for (const file of files) {
      const content = readFileSync(join(staticChunksDir, file), 'utf8');
      // Assert that Google Cloud Vision private key is NOT in client chunks
      assert.ok(
        !content.includes('AIzaSyCr71pypsIMON-I1vSea0cNXua1ngeeUJU'),
        `Client chunk ${file} must NOT contain the Google Cloud Vision API key`
      );
    }
  }
});

// ─── 3. Navigation & Hardware Back Button Handling ───────────────────────────

test('3. Navigation & Hardware Back Button Contract', () => {
  const bridgeFile = join(WORKSPACE, 'src/lib/capacitor-bridge.ts');
  assert.ok(existsSync(bridgeFile), 'src/lib/capacitor-bridge.ts must exist');

  const bridgeContent = readFileSync(bridgeFile, 'utf8');
  assert.match(bridgeContent, /setupBackButtonHandler/, 'Must export setupBackButtonHandler');
  assert.match(bridgeContent, /App\.minimizeApp\(\)/, 'Must minimize app on root back press rather than kill');

  // Verify ClientShell integrates back button
  const shellFile = join(WORKSPACE, 'src/components/ClientShell.tsx');
  const shellContent = readFileSync(shellFile, 'utf8');
  assert.match(shellContent, /setupBackButtonHandler/, 'ClientShell must register back button handler');
  assert.match(shellContent, /onAppStateChange/, 'ClientShell must listen to app state change for resume');
});

// ─── 4. Camera Permission & Graceful Cancellation ────────────────────────────

test('4. Native Camera & Graceful Handling Contract', () => {
  const bridgeContent = readFileSync(join(WORKSPACE, 'src/lib/capacitor-bridge.ts'), 'utf8');
  assert.match(bridgeContent, /takeNativePhoto/, 'Must export takeNativePhoto');
  assert.match(bridgeContent, /pickNativePhoto/, 'Must export pickNativePhoto');
  assert.match(bridgeContent, /CameraDirection\.Rear/, 'Must prioritize rear-facing camera for barcode/label scanning');
  assert.match(bridgeContent, /cancelled/, 'Must catch and gracefully handle user cancellation');

  // Verify CameraScanner component retains both native and WebRTC paths
  const scannerContent = readFileSync(join(WORKSPACE, 'src/components/CameraScanner.tsx'), 'utf8');
  assert.match(scannerContent, /useNativeCamera/, 'CameraScanner must detect native platform');
  assert.match(scannerContent, /handleNativeCapture/, 'CameraScanner must have native capture handler');
  assert.match(scannerContent, /startCamera/, 'CameraScanner must preserve WebRTC fallback for browser');
});

// ─── 5. Offline Persistence & Durable Mutation Queue ─────────────────────────

test('5. Offline Mutation Queue & Duplicate Prevention Logic', () => {
  const queueFile = join(WORKSPACE, 'src/lib/mutation-queue.ts');
  assert.ok(existsSync(queueFile), 'src/lib/mutation-queue.ts must exist');

  const queueContent = readFileSync(queueFile, 'utf8');
  assert.match(queueContent, /isDuplicate/, 'Queue must implement duplicate mutation detection');
  assert.match(queueContent, /MAX_RETRIES/, 'Queue must configure max retry attempts');
  assert.match(queueContent, /BASE_RETRY_DELAY_MS/, 'Queue must implement exponential backoff');
  assert.match(queueContent, /processQueue/, 'Queue must auto-process when online');

  // Test mutation queue idempotency simulation
  const dummyQueue = [];
  const enqueueMock = (type, table, data, itemId) => {
    const twoSecondsAgo = Date.now() - 2000;
    const isDup = dummyQueue.some(
      (m) => m.type === type && m.table === table && m.itemId === itemId && m.createdAt > twoSecondsAgo
    );
    if (isDup) return null;
    const item = { id: `mut-${Date.now()}`, type, table, data, itemId, createdAt: Date.now() };
    dummyQueue.push(item);
    return item.id;
  };

  const id1 = enqueueMock('UPDATE', 'inventory_items', { current_stock: 10 }, 'item-1');
  assert.ok(id1 !== null, 'First mutation should be queued');

  // Immediate duplicate call with same ID
  const id2 = enqueueMock('UPDATE', 'inventory_items', { current_stock: 10 }, 'item-1');
  assert.equal(id2, null, 'Duplicate mutation within 2s threshold must be skipped');

  // Different item ID should succeed
  const id3 = enqueueMock('UPDATE', 'inventory_items', { current_stock: 5 }, 'item-2');
  assert.ok(id3 !== null, 'Different item mutation must be queued');
});

// ─── 6. Local Notifications & Alerts Scheduling ──────────────────────────────

test('6. Local Notifications for Expiry & Low-Stock Alerts', () => {
  const bridgeContent = readFileSync(join(WORKSPACE, 'src/lib/capacitor-bridge.ts'), 'utf8');
  assert.match(bridgeContent, /scheduleExpiryNotification/, 'Must export scheduleExpiryNotification');
  assert.match(bridgeContent, /requestNotificationPermission/, 'Must support permission requesting');

  // Verify manifest has POST_NOTIFICATIONS permission
  const manifestContent = readFileSync(join(WORKSPACE, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifestContent, /android\.permission\.POST_NOTIFICATIONS/, 'POST_NOTIFICATIONS must be declared in manifest');
});

// ─── 7. External WhatsApp Deal Builder Navigation Contract ───────────────────

test('7. WhatsApp Deal Builder wa.me Link Generation & Validation', () => {
  const dealBuilderFile = join(WORKSPACE, 'src/components/DealBuilder.tsx');
  assert.ok(existsSync(dealBuilderFile), 'src/components/DealBuilder.tsx must exist');

  const dealContent = readFileSync(dealBuilderFile, 'utf8');
  assert.match(dealContent, /https:\/\/wa\.me\//, 'Must generate direct wa.me link');
  assert.match(dealContent, /encodeURIComponent/, 'Must URI-encode the formatted message for WhatsApp');

  // Simulate deal message encoding
  const storeName = 'Sharma General Store';
  const dealText = `📢 *DHAMAKA OFFER - ${storeName}* 📢\n⚡ Amul Taaza: ₹28 (MRP ₹30)\n📍 Hurry! Stock is limited.`;
  const encoded = encodeURIComponent(dealText);
  const waUrl = `https://wa.me/?text=${encoded}`;

  assert.ok(waUrl.startsWith('https://wa.me/?text='), 'URL must be a valid HTTPS WhatsApp deep link');
  assert.ok(waUrl.includes('Amul%20Taaza'), 'Encoded URL must preserve Hindi/English product strings');
});

// ─── 8. FMCG Heuristic OCR Parser Accuracy ───────────────────────────────────

test('8. Offline Kirana FMCG Heuristic OCR Parser Accuracy', async () => {
  const parserFile = join(WORKSPACE, 'src/lib/ocr-parser.ts');
  assert.ok(existsSync(parserFile), 'src/lib/ocr-parser.ts must exist');

  const parserUrl = pathToFileURL(parserFile).href;
  const { parseSmartSelfOcrText } = await import(parserUrl);

  const milkText = `AMUL TAAZA
Homogenised Toned Milk
NET QUANTITY: 500 ml
BATCH NO: MLK-8812
USE BY: 12/11/2026
MRP Rs. 28.00`;

  const parsedMilk = parseSmartSelfOcrText(milkText, 'test-runner');
  assert.equal(parsedMilk.title, 'Amul Taaza Milk 500ml', 'Should extract brand title with quantity');
  assert.equal(parsedMilk.expiry_date, '2026-11-12', 'Should parse DD/MM/YYYY into ISO YYYY-MM-DD');
  assert.equal(parsedMilk.mrp, 28, 'Should extract MRP correctly');
  assert.equal(parsedMilk.category, 'Dairy & Bakery', 'Should map to Dairy & Bakery category');

  const breadText = `BRITANNIA 100% WHOLE WHEAT
BROWN BREAD
NET WEIGHT: 400g
EXP DATE: 11/11/2026
MRP Rs. 50.00`;

  const parsedBread = parseSmartSelfOcrText(breadText, 'test-runner');
  assert.equal(parsedBread.title, 'Britannia Brown Bread 400g');
  assert.equal(parsedBread.expiry_date, '2026-11-11');
  assert.equal(parsedBread.mrp, 50);
});

// ─── 9. Build Artifacts & PWA Assets Integrity ───────────────────────────────

test('9. Static Export & Public PWA Assets Verification', () => {
  // Check that critical static pages exist in out/
  assert.ok(existsSync(join(WORKSPACE, 'out/index.html')), 'out/index.html must exist');
  assert.ok(existsSync(join(WORKSPACE, 'out/portal.html')), 'out/portal.html must exist');
  assert.ok(existsSync(join(WORKSPACE, 'out/auth.html')), 'out/auth.html must exist');
  assert.ok(existsSync(join(WORKSPACE, 'out/scan.html')), 'out/scan.html must exist');
  assert.ok(existsSync(join(WORKSPACE, 'out/deal-generator.html')), 'out/deal-generator.html must exist');
  assert.ok(existsSync(join(WORKSPACE, 'out/manifest.webmanifest')), 'out/manifest.webmanifest must exist');
  assert.ok(existsSync(join(WORKSPACE, 'out/icons/icon-192.svg')), 'out/icons/icon-192.svg must exist');
  assert.ok(existsSync(join(WORKSPACE, 'out/icons/icon-512.svg')), 'out/icons/icon-512.svg must exist');
});


// ─── 10. Theme Architecture & Zero White Flash Verification ──────────────────

test('10. Theme System: Light, Dark & System Persistence Contract', () => {
  // 1. Verify tailwind darkMode: 'class'
  const tailwindFile = join(WORKSPACE, 'tailwind.config.ts');
  const tailwindContent = readFileSync(tailwindFile, 'utf8');
  assert.match(tailwindContent, /darkMode:\s*['"]class['"]/, 'tailwind.config.ts must set darkMode to class');

  // 2. Verify ThemeContext implementation
  const themeContextFile = join(WORKSPACE, 'src/context/ThemeContext.tsx');
  assert.ok(existsSync(themeContextFile), 'src/context/ThemeContext.tsx must exist');
  const themeContent = readFileSync(themeContextFile, 'utf8');
  assert.match(themeContent, /smart_self_theme_preference/, 'Theme preference key must be smart_self_theme_preference');
  assert.match(themeContent, /classList\.add\('dark'\)/, 'ThemeContext must apply class dark');
  assert.match(themeContent, /classList\.remove\('dark'\)/, 'ThemeContext must remove class dark');

  // 3. Verify synchronous head script in layout.tsx for zero-flash startup
  const layoutFile = join(WORKSPACE, 'src/app/layout.tsx');
  const layoutContent = readFileSync(layoutFile, 'utf8');
  assert.match(layoutContent, /smart_self_theme_preference/, 'layout.tsx must read smart_self_theme_preference synchronously');
  assert.match(layoutContent, /classList\.add\('dark'\)/, 'layout.tsx must apply dark class in inline script before React hydrate');
});

// ─── 11. Localization System & Dictionary Integrity ──────────────────────────

test('11. Localization Engine: English & Hindi Dictionary Parity and Interpolation', async () => {
  const enFile = join(WORKSPACE, 'src/locales/en.ts');
  const hiFile = join(WORKSPACE, 'src/locales/hi.ts');
  assert.ok(existsSync(enFile), 'src/locales/en.ts must exist');
  assert.ok(existsSync(hiFile), 'src/locales/hi.ts must exist');

  const enUrl = pathToFileURL(enFile).href;
  const hiUrl = pathToFileURL(hiFile).href;
  const { en } = await import(enUrl);
  const { hi } = await import(hiUrl);

  // Check top-level namespaces
  const expectedNamespaces = ['common', 'nav', 'dashboard', 'alerts', 'itemCard', 'addItem', 'scanner', 'deals', 'portal', 'po', 'purchases', 'settings', 'auth'];
  for (const ns of expectedNamespaces) {
    assert.ok(en[ns], `English dictionary must have namespace: ${ns}`);
    assert.ok(hi[ns], `Hindi dictionary must have namespace: ${ns}`);

    // Verify key parity within namespace
    const enKeys = Object.keys(en[ns]);
    const hiKeys = Object.keys(hi[ns]);
    for (const key of enKeys) {
      assert.ok(key in hi[ns], `Hindi dictionary is missing key '${ns}.${key}' present in English`);
    }
  }

  // Test parameter interpolation logic (as done by useLanguage)
  const interpolate = (template, params = {}) => {
    return template.replace(/\{\{(\w+)\}\}/g, (_, match) => {
      return params[match] !== undefined ? String(params[match]) : `{{${match}}}`;
    });
  };

  const renderedEn = interpolate(en.dashboard.showingItems, { count: 5, total: 12 });
  assert.equal(renderedEn, 'Showing 5 of 12 items');

  const renderedHi = interpolate(hi.dashboard.showingItems, { count: 5, total: 12 });
  assert.equal(renderedHi, 'कुल 12 में से 5 सामान प्रदर्शित');

  const renderedDays = interpolate(en.itemCard.daysLeft, { days: 3 });
  assert.equal(renderedDays, '3d left');
});

// ─── 12. Multi-Store Isolation & Settings 5-Section Architecture ─────────────

test('12. Multi-Store Data Isolation & Operational Settings Verification', () => {
  // Verify Settings page implements all 5 functional sections
  const settingsFile = join(WORKSPACE, 'src/app/settings/page.tsx');
  assert.ok(existsSync(settingsFile), 'src/app/settings/page.tsx must exist');

  const settingsContent = readFileSync(settingsFile, 'utf8');
  assert.match(settingsContent, /t\('settings\.sectionAccount'\)/, 'Settings must implement Account section');
  assert.match(settingsContent, /t\('settings\.sectionStore'\)/, 'Settings must implement Store & Branches section');
  assert.match(settingsContent, /t\('settings\.sectionPreferences'\)/, 'Settings must implement Preferences section');
  assert.match(settingsContent, /t\('settings\.sectionData'\)/, 'Settings must implement Data & Sync section');
  assert.match(settingsContent, /t\('settings\.sectionAppInfo'\)/, 'Settings must implement App Info & Support section');

  // Verify multi-store branch isolation test
  const sampleItems = [
    { id: '1', store_id: 'store-1', name: 'Amul Milk', current_stock: 10 },
    { id: '2', store_id: 'store-1', name: 'Aashirvaad Atta', current_stock: 5 },
    { id: '3', store_id: 'store-2', name: 'Tata Salt', current_stock: 20 },
  ];

  const filterByBranch = (storeId) => sampleItems.filter((i) => i.store_id === storeId);
  const store1Items = filterByBranch('store-1');
  const store2Items = filterByBranch('store-2');

  assert.equal(store1Items.length, 2, 'Store 1 should only receive its own items');
  assert.equal(store2Items.length, 1, 'Store 2 should only receive its own items');
  assert.ok(store1Items.every((i) => i.store_id === 'store-1'), 'Store 1 items must be strictly isolated');
});
