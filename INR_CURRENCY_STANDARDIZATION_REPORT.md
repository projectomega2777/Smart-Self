# KiranaAssist — INR Currency Standardization & Arithmetic Engine Report

**Status:** IMPLEMENTED & VERIFIED  
**Date:** 2026-11-22  
**Branch:** `phase-4.4.1-security-remediation`  

---

## 1. Overview & Standard Specification

KiranaAssist is designed for retail kirana stores operating in India. In Phase 4.4.1, all monetary operations across the application layers (domain logic, presentation, database serialization, offline mutation queue) were standardized to use Indian Rupees (INR) exclusively.

### Canonical Currency Specifications
- **ISO Currency Code:** `INR`
- **Currency Symbol:** `₹` (U+20B9 Indian Rupee Sign)
- **Default Formatting Locale:** `en-IN`
- **Standard Formatting Pattern:** `₹1,23,456.78` (Lakh / Crore grouping system with exactly two decimal places for paise).
- **Paise Precision:** Integer paise representation ($1 \text{ Rupee} = 100 \text{ Paise}$) to prevent IEEE 754 floating-point accumulation drift.

---

## 2. Centralized Currency Engine (`src/lib/currency.ts`)

A dedicated module was introduced at `src/lib/currency.ts` to centralize all currency configuration and financial mathematics:

```typescript
export const CURRENCY_CODE = 'INR';
export const CURRENCY_SYMBOL = '₹';
export const DEFAULT_CURRENCY_LOCALE = 'en-IN';

export const inrFormatter = new Intl.NumberFormat(DEFAULT_CURRENCY_LOCALE, {
  style: 'currency',
  currency: CURRENCY_CODE,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return '₹0.00';
  }
  return inrFormatter.format(amount);
}

export function formatCurrency(amount: number | null | undefined): string {
  return formatINR(amount);
}
```

### Integer Paise Arithmetic
To prevent floating-point inaccuracies inherent in JavaScript numbers (such as `0.1 + 0.2 === 0.30000000000000004`), exact paise conversion functions were established:
- `toPaise(rupees)`: Converts a rupee amount to integer paise via `Math.round(rupees * 100)`.
- `fromPaise(paise)`: Converts integer paise back to a rupee amount rounded to 2 decimals.
- `addMoney(a, b)`: Exact addition using paise.
- `subtractMoney(a, b)`: Exact subtraction using paise.
- `multiplyMoney(amount, factor)`: Multiplies and rounds to the nearest integer paise.
- `calculateLineTotalPaise(quantity, unitPrice, discount)`: Exact line total math: $\max(0, \text{round}(q \times p_{\text{paise}}) - d_{\text{paise}})$.

---

## 3. Acceptance Example Matrix

All values were verified against the exact acceptance example matrix:

| Input | Standard Output | Verified In Test Suite |
| :--- | :--- | :--- |
| `formatINR(100)` | `'₹100.00'` | Scope H1 — **PASS** |
| `formatINR(1250.5)` | `'₹1,250.50'` | Scope H1 — **PASS** |
| `formatINR(125000)` | `'₹1,25,000.00'` | Scope H1 — **PASS** |
| `formatINR(1234567.89)` | `'₹12,34,567.89'` | Scope H1 — **PASS** |
| `formatINR(0)` | `'₹0.00'` | Scope H1 — **PASS** |
| `formatINR(null)` | `'₹0.00'` | Scope H1 — **PASS** |
| `formatINR(undefined)` | `'₹0.00'` | Scope H1 — **PASS** |
| `formatINR(NaN)` | `'₹0.00'` | Scope H1 — **PASS** |

---

## 4. Elimination of Foreign Currency Symbols

An audit of the presentation layer identified foreign currency icons (`DollarSign` from `lucide-react`) in four purchases module components. These were systematically replaced with `IndianRupee` or `CURRENCY_SYMBOL`:

1. `src/components/purchases/InvoiceList.tsx` — Replaced `DollarSign` with `IndianRupee`.
2. `src/components/purchases/PurchasesOverview.tsx` — Replaced `DollarSign` with `IndianRupee`.
3. `src/components/purchases/RecordPaymentModal.tsx` — Replaced `DollarSign` with `IndianRupee`.
4. `src/components/purchases/PurchaseReturnDetailModal.tsx` — Replaced `DollarSign` with `IndianRupee`.

---

## 5. Elimination of Paise Truncation

Prior to Phase 4.4.1, `src/lib/utils.ts` configured `maximumFractionDigits: 0`, which caused decimal paise (e.g. `₹50.50`) to be truncated to whole rupees (`₹51` or `₹50`). 

- `src/lib/utils.ts` was refactored to re-export `formatCurrency` and `formatINR` directly from `src/lib/currency.ts`.
- `src/context/LanguageContext.tsx` was unified to consume `formatINR` from `@/lib/currency`, ensuring complete formatting parity across English and Hindi interfaces.
- Standardized currency formatting was applied across all Purchases and Portal modals:
  - `InvoiceDetailModal.tsx`
  - `InvoiceFormModal.tsx`
  - `PurchaseOrderDetailModal.tsx`
  - `PurchaseOrderFormModal.tsx`
  - `PurchaseReturnFormModal.tsx`
  - `SupplierDetailModal.tsx`
  - `SupplierPoGeneratorModal.tsx`
  - `src/app/purchases/page.tsx`

---

## 6. Data Migration & Persistence Safety

- In PostgreSQL, monetary fields continue to be stored in canonical standard numeric types (`numeric(10, 2)` or `numeric(12, 2)`).
- No destructive database alterations or column renames were executed.
- Existing sales, invoices, purchases, returns, and pricing tiers remain 100% backward-compatible and intact.
