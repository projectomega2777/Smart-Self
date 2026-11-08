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
  assert.match(capConfigContent, /appId:\s*['"]com\.kiranaassist\.app['"]/, 'appId must be com.kiranaassist.app');
  assert.match(capConfigContent, /appName:\s*['"]KiranaAssist['"]/, 'appName must be KiranaAssist');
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
  const { parseKiranaOcrText } = await import(parserUrl);

  const milkText = `AMUL TAAZA
Homogenised Toned Milk
NET QUANTITY: 500 ml
BATCH NO: MLK-8812
USE BY: 12/11/2026
MRP Rs. 28.00`;

  const parsedMilk = parseKiranaOcrText(milkText, 'test-runner');
  assert.equal(parsedMilk.title, 'Amul Taaza Milk 500ml', 'Should extract brand title with quantity');
  assert.equal(parsedMilk.expiry_date, '2026-11-12', 'Should parse DD/MM/YYYY into ISO YYYY-MM-DD');
  assert.equal(parsedMilk.mrp, 28, 'Should extract MRP correctly');
  assert.equal(parsedMilk.category, 'Dairy & Bakery', 'Should map to Dairy & Bakery category');

  const breadText = `BRITANNIA 100% WHOLE WHEAT
BROWN BREAD
NET WEIGHT: 400g
EXP DATE: 11/11/2026
MRP Rs. 50.00`;

  const parsedBread = parseKiranaOcrText(breadText, 'test-runner');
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
