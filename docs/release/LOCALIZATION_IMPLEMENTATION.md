# KiranaAssist Localization Architecture & Implementation
## Document ID: `LOCALIZATION_IMPLEMENTATION.md`
**Author:** Lead UI/UX Engineer & Frontend Architect  
**Version:** 2.0.0-production  
**Status:** Implemented & Verified  

---

## 1. Executive Summary

KiranaAssist features a structured, high-performance internationalization (i18n) and localization (l10n) engine specifically designed for Indian Kirana retailers.

The architecture provides:
- First-class support for **English** and **Hindi (हिन्दी)**.
- Extensibility for regional Indian languages (e.g. Marathi, Gujarati, Tamil, Telugu, Bengali) by dropping in additional dictionary modules without modifying core application code.
- Immediate UI reactivity upon language selection with zero application reload.
- Persistent language preference stored in local persistence.
- Locale-aware number, date, and Indian Rupee (`₹`) currency formatting.
- Strict protection of user data: product names, store names, supplier names, and customer phone numbers remain untranslated and intact.

---

## 2. Technical Architecture

### 2.1 Dictionary Schema & Typing
- **Source of Truth:** `src/locales/en.ts` exports the typed TypeScript interface `TranslationKeys`.
- **Target Locales:** `src/locales/hi.ts` strictly satisfies `TranslationKeys`. If any key is missing or misspelled in a locale dictionary, the TypeScript compiler catches it at build time.
- **Hierarchical Namespaces:**
  - `common`: Global verbs (save, cancel, delete, edit, back, close, loading, search).
  - `nav`: Navigation tabs and header badges.
  - `dashboard`: Inventory list headers, search placeholders, filter status.
  - `alerts`: Expiry and low-stock warning banners.
  - `itemCard`: Stock steppers, pricing labels, expiry status badges.
  - `addItem`: Product creation and edit form fields, validation messages.
  - `scanner`: Camera OCR viewfinder, capture buttons, extracted review fields.
  - `deals`: WhatsApp deal builder, discount controls, formatted message preview.
  - `portal`: Executive metrics, master table columns, financial calculations.
  - `po`: Supplier wholesale purchase order generator and distribution templates.
  - `settings`: 5-section configuration controls.
  - `auth`: Multi-branch switcher and authentication modals.

### 2.2 Dynamic Translation Hook (`t`)
The `useLanguage()` hook provides the `t(keyPath, params)` function:
```typescript
const { t, formatCurrency, formatDate } = useLanguage();

// Basic lookup
<h1>{t('dashboard.title')}</h1>

// Interpolation with parameters
<p>{t('dashboard.showingItems', { count: displayed.length, total: items.length })}</p>

// Localized Indian currency
<span>{formatCurrency(item.selling_price)}</span>
```

### 2.3 Resilient Fallback Strategy
1. The hook resolves the requested path against the active language dictionary (`hi`).
2. If a key is undefined, it automatically falls back to the English dictionary (`en`).
3. If the key is absent in both dictionaries, it returns the raw `keyPath` string, preventing application crashes.

### 2.4 Cultural & Retail Nuance in Hindi Translations
Rather than machine-translated literal strings, the Hindi dictionary uses terms familiar to Indian shopkeepers:
- "Inventory" $\rightarrow$ **इन्वेंट्री / स्टॉक**
- "Near Expiry" $\rightarrow$ **जल्द खराब होने वाले सामान**
- "Low Stock Alert" $\rightarrow$ **स्टॉक खत्म होने वाला है**
- "Cost Price" $\rightarrow$ **खरीद लागत भाव**
- "Selling Price / MRP" $\rightarrow$ **बिक्री भाव / एमआरपी**
- "Wholesale PO" $\rightarrow$ **थोक खरीद ऑर्डर (PO)**
