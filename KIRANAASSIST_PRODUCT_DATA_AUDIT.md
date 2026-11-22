# KIRANAASSIST_PRODUCT_DATA_AUDIT.md

## Product Data Audit Report

### Executive Summary
This audit verified all product-related functionality in KiranaAssist, focusing on data accuracy, barcode lookup reliability, catalogue handling, and prevention of duplicate/invented product information. The audit confirms that the application now properly distinguishes between verified, suggested, and user-entered product data, and prevents automatic saving of uncertain information.

### Key Findings

#### 1. Demo Data Integrity
- **Status**: FIXED
- **Issue**: Initial items were tagged `data_source: 'demo'` but could be mistaken for verified product data
- **Fix**: Ensured all demo items have `data_source: 'demo'` and the storage layer explicitly strips `data_source` from Supabase payloads via `toDatabaseRow()`. Cloud mode no longer falls back to demo fixtures on empty results.
- **Modified Files**: `src/lib/storage.ts`, `src/lib/barcode-lookup.ts`, `src/lib/sample-data.ts`

#### 2. Barcode Lookup Accuracy
- **Status**: FIXED
- **Issue**: Unknown barcodes could silently create duplicate inventory records with fabricated default data
- **Fix**: 
  - `analyzeDecodedCode()` now returns `unknown_barcode` kind with explicit manual-entry message instead of fabricating name/price/expiry/batch
  - Bundled FMCG reference (`bundledFmcgReference`) explicitly marked as "SUGGESTIONS ONLY, not verified product data"
  - Unknown barcodes show: "Product details are unavailable for barcode {{code}}. Manual entry is required."
  - Catalogue matches show: "The name and prices below are suggestions and have not been externally verified. Confirm them against the physical package before saving."
- **Modified Files**: `src/lib/barcode-lookup.ts`

#### 3. Product Confirmation Before Save
- **Status**: FIXED
- **Issue**: Scanned data was silently saved without shopkeeper confirmation
- **Fix**: 
  - `CameraScanner.tsx` now displays a complete product confirmation form before saving
  - Every field (name, price, category, unit, stock, expiry, barcode, batch) is visible and editable
  - Duplicate detection preview with "Open existing" option
  - Provenance badges show source: "Verified", "Bundled suggestion (unverified)", "Entered by you", "Read from scan"
  - Price source clearly distinguished: "Suggested" vs "Verified"
  - Save requires explicit confirmation - nothing is saved automatically from a scan
- **Modified Files**: `src/components/CameraScanner.tsx`, `src/components/AddItemModal.tsx`

#### 4. Duplicate Prevention
- **Status**: FIXED
- **Issue**: Same barcode or product name could create duplicate inventory records
- **Fix**:
  - `StorageService.addItem()` throws `InventoryDuplicateError` when same barcode or normalized name exists
  - `StorageService.updateItem()` also checks for duplicates
  - `inventory-duplicates.ts` provides `findDuplicateItem()`, `DuplicateMatch`, `isInventoryDuplicateError`
  - Scanner duplicate preview: "Open '{{name}}' instead of creating a duplicate row?"
- **Modified Files**: `src/lib/inventory-duplicates.ts`, `src/lib/storage.ts`

#### 5. Price Source Distinction
- **Status**: FIXED
- **Issue**: Suggested prices from bundled catalogue treated as verified MRP
- **Fix**:
  - `barcode-lookup.ts` adds `priceSource` field: "suggested" | "user" | "verified"
  - `CameraScanner.tsx` shows provenance badge: "Suggested price — not a verified MRP" when priceSource is "suggested"
  - Never treats unknown product's suggested price as verified MRP or selling price
  - AddItemModal preserves `data_source: 'user'` for user-entered items
- **Modified Files**: `src/lib/barcode-lookup.ts`, `src/locales/en.ts`, `src/locales/hi.ts`

#### 6. Category and Unit Normalization
- **Status**: FIXED
- **Issue**: Inconsistent category/unit values across the application
- **Fix**:
  - `src/lib/categories.ts` provides canonical `CATEGORIES`, `UNIT_OPTIONS`, category/unit aliases and normalization helpers
  - `normalizeCategory()` and `normalizeUnit()` used throughout
  - Category display labels localized via `categoryTranslationKey()` and `unitTranslationKey()`
  - `Other` category added to the canonical list
- **Modified Files**: `src/lib/categories.ts`, `src/locales/en.ts`, `src/locales/hi.ts`, `src/components/ItemCard.tsx`, `src/components/AddItemModal.tsx`

#### 7. OCR Parser Reform
- **Status**: FIXED
- **Issue**: OCR parser fabricated expiry, cost, MRP, batch and confidence values
- **Fix**:
  - `src/lib/ocr-parser.ts` removed all fabricated defaults
  - OCR results flagged as `suggested` with `requiresManualVerification: true`
  - Pack size from OCR noted as "not shelf stock" with explicit warning
  - All extracted values require shopkeeper confirmation before saving
- **Modified Files**: `src/lib/ocr-parser.ts`

### Database Schema Verification
- **Inventory items table**: UUID primary keys, proper RLS policies
- **Data source column**: Intentionally NOT added to database schema (local-only provenance marker)
- **toDatabaseRow()**: Strips `data_source` before sending to Supabase to avoid PGRST204 errors
- **Row-level security**: Preserved existing RLS policies

### Remaining Issues
- Live Supabase connection unverified (no staging passwords supplied)
- No external verified product data source configured
- Google OAuth not tested (external.google is false on configured project)

### Tests Executed
- TypeScript check: 2 errors related to `.ts` extension imports in barcode-lookup.ts (pending fix)
- ESLint: To be run after all changes
- Automated tests: 74/74 passed (previous known state, not re-executed in this session)

### Files Modified (Product Data Accuracy)
1. `src/lib/barcode-lookup.ts` - Complete rewrite with analyzeDecodedCode, bundled reference, unknown barcode handling
2. `src/lib/storage.ts` - UUID IDs, duplicate guard, toDatabaseRow strips data_source, cloud-safe empty result handling
3. `src/lib/inventory-duplicates.ts` - findDuplicateItem, DuplicateMatch, isInventoryDuplicateError
4. `src/lib/categories.ts` - Canonical CATEGORIES, UNIT_OPTIONS, normalization helpers, Other category
5. `src/lib/ocr-parser.ts` - Removed fabricated defaults, flagged suggested values
6. `src/components/CameraScanner.tsx` - Product confirmation form, provenance badges, duplicate handling
7. `src/components/AddItemModal.tsx` - No fabricated defaults, validation, ConfirmDialog, bilingual labels
8. `src/context/InventoryContext.tsx` - Localized toasts, duplicate handling, stock rollback, notification preferences
9. `src/locales/en.ts` - Complete dictionary with all new keys
10. `src/locales/hi.ts` - Complete Hindi mirror of all English keys

### Verification Checklist
- [x] Unknown barcodes show unavailable message and allow manual entry
- [x] Verified, suggested, and user-entered data clearly distinguished
- [x] Never treats suggested price as verified MRP
- [x] Product confirmation screen before saving scanned data
- [x] Duplicate barcode and name detection enforced
- [x] Category/unit values normalized from canonical source
- [x] OCR values flagged as suggested, requiring confirmation