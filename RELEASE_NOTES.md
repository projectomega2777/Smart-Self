# KiranaAssist — Release Notes (v1.1.1-security-release)

**Date:** 2026-12-02  
**Base Commit:** `7553319` (`security: complete Phase 4.5 remediation and independent verification`) + Post-Phase 4.5 Release Hardening

---

## Highlights

- **Phase 4.4 & 4.5 Security Hardening:**
  - `private` schema isolation, `FORCE ROW LEVEL SECURITY` on ledger/ticket/secret tables, and `search_path = ""` on all `SECURITY DEFINER` functions.
  - HMAC-SHA256 device-bound offline authorization tickets with `FOR UPDATE` single-redemption replay protection.
  - Atomic `post_grn_receipt_atomic` and `post_purchase_return_atomic` `SECURITY DEFINER` RPCs with `idempotency_key`, `p_po_id` store ownership checks, and deterministic `ORDER BY id ASC` locking.
  - Cross-user and cross-store offline `MutationQueue` replay protection (`42501`) and full `localStorage` session cache cleanup (`kirana_returns_*`, `kirana_invoices_*`, `kirana_payments_*`).
- **Application & Retail Logic Hardening:**
  - Integer-paise currency arithmetic in `invoice-payment-service.ts` (`toPaise` / `fromPaise` / `sumMoney`) and strict finite-amount validation.
  - Enabled `eslint.ignoreDuringBuilds = false` and `typescript.ignoreBuildErrors = false` in `next.config.mjs`.
  - Fixed React hook dependency warnings, replaced blocking `window.alert` in `PwaInstallPrompt.tsx` with toast notification, and added `noopener,noreferrer` to external `window.open` calls.
- **CI/CD & Documentation:**
  - Added `.github/workflows/ci.yml`, cleaned `.env.example`, and added complete database migration, rollback, environment, and readiness documentation.
