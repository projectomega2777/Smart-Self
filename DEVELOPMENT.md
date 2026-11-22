# KiranaAssist — Developer & Contributor Guide

**Document Version:** 1.2.0  
**Status:** Canonical Development Manual  

---

## 1. Prerequisites

- **Node.js:** v20.x or higher LTS
- **Package Manager:** npm v10+
- **Database Engine (for tests):** Uses `@electric-sql/pglite` (embedded in-memory PostgreSQL; no local Docker or PostgreSQL daemon required to run automated tests).
- **Mobile Development (Optional):** Android Studio Jellyfish/Koala+ with Android SDK 34/35 and JDK 17 for native Android APK builds.

---

## 2. Environment Configuration

Copy the example environment configuration into `.env.local`:

```bash
cp .env.example .env.local
```

### Environment Variables Reference

| Variable | Required | Description |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes (Cloud) | Public project URL for Supabase instance. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes (Cloud) | Public anonymous key for client-side API requests. |
| `NEXT_PUBLIC_GOOGLE_CLOUD_VISION_API_KEY` | Optional | Google Vision API key for enhanced cloud OCR parsing. |

*Note: KiranaAssist operates gracefully in local offline mode even when Supabase environment variables are omitted or offline.*

---

## 3. Local Development

Start the Next.js development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

- Press `Ctrl+K` to trigger global search.
- Press `F1` or click Quick Actions for immediate POS billing.
- Switch branches or languages in the top universal header.

---

## 4. Automated Testing

KiranaAssist features comprehensive test coverage across 3 dedicated test suites:

### 4.1 System & Android Suite (123 Tests)
Verifies authentication lifecycle, session recovery, RLS database policies, hardware back button, native camera contracts, and scanner accuracy:
```bash
npm test
```

### 4.2 Inventory & Procurement Suite (115 Tests)
Runs full database migrations in embedded PostgreSQL, verifying fractional stock, unit-aware conversions, procurement GRN, and tiered pricing:
```bash
npm run test:inventory
```

### 4.3 Voice & Multilingual Engine (13 Tests)
Verifies Hindi, Hinglish, and English spoken quantity parsing:
```bash
npm run test:voice
```

---

## 5. Build Process & Static Export

The project uses Next.js static HTML/JS export (`output: 'export'`) to produce clean, dependency-free web bundles that serve as the PWA and Android Capacitor web assets:

```bash
npm run build
```

Build outputs are generated in the `out/` directory.

---

## 6. Android Packaging with Capacitor

Synchronize web assets and build native Android debug APKs:

```bash
# 1. Build and synchronize with Capacitor
npm run build:android

# 2. Build debug APK using Gradle wrapper
npm run android:debug

# 3. Or launch Android Studio
npm run cap:open
```

The compiled debug APK is located at:
`android/app/build/outputs/apk/debug/app-debug.apk`
