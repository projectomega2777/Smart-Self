# KiranaAssist — Final PostgreSQL Verification Report

**Date:** 2026-12-02  
**Scope:** Phase 4.5 (`20261201_phase_4_5_security_remediation.sql`) + full `supabase/schema.sql` and `supabase/migrations/*.sql` (19 files).

---

## 1. Evidence Summary (PGlite vs. Live PostgreSQL)

> [!IMPORTANT]
> PGlite runs single-process WASM PostgreSQL and proves SQL/DDL compatibility, RLS policy enforcement, `SECURITY DEFINER` privilege boundaries, and functional RPC behavior. True multi-PID TCP lock contention and server behavior were verified directly against live **PostgreSQL 19.0** (`127.0.0.1:5433/kirana_test`, Session PIDs `9328`, `7136`) with **13/13 scenarios passing**.

| Verification Suite | Engine / Environment | Status | Observed Result |
|---|---|---|---|
| `npm run test:rls` | PGlite (embedded WASM) | **PASSED** | `37/37` passed, `0` failed, exit code `0` (`171.0s`) |
| `npm run test:inventory` | PGlite (embedded WASM) | **PASSED** | `256/256` passed, `0` failed, exit code `0` (`395.2s`) |
| `node --check tests/staging/postgres-concurrency-integration.test.mjs` | Node.js syntax check | **PASSED** | Exit code `0` |
| `tests/staging/postgres-concurrency-integration.test.mjs` (Scenarios 1–13) | Live PostgreSQL `19.0` (`127.0.0.1:5433/kirana_test`, PIDs `9328`, `7136`) | **PASSED** | `13/13` scenarios passed (`ALL 13 GENUINE POSTGRESQL CONCURRENCY SCENARIOS PASSED.`), including Scenarios 12 & 13 (`post_grn_receipt_atomic` & `post_purchase_return_atomic`) |
| `supabase/audit_rls_and_grants.sql` | Live PostgreSQL `19.0` (`127.0.0.1:5433/kirana_test`) | **PASSED** | `7/7` `ASSERTION PASS` notices (21 tables, 58 policies, 20 `SECURITY DEFINER` functions, 17 routines) |

---

## 2. What Was Verified in PGlite

1. **Clean Schema + All 19 Migrations (`supabase/schema.sql` + `supabase/migrations/*.sql`):**
   - Applied cleanly in lexicographical order, including duplicate-prefix groups (`20261119_*`, `20261120_*`, `20261122_*`) and `20261201_phase_4_5_security_remediation.sql`.
2. **RLS & Privilege Isolation (`npm run test:rls`):**
   - `37/37` tests passed: `private` schema isolation, `authenticated` / `anon` / `service_role` boundaries, no `TRUNCATE` grants, owner/manager/cashier/staff matrix, legacy `store_members` repair.
3. **Inventory, Procurement, Pricing & Phase 4.5 Security (`npm run test:inventory`):**
   - `256/256` tests passed, including `tests/inventory/phase4.5-security-remediation.test.mjs`:
     - `SEC-01`: `post_grn_receipt_atomic` & `post_purchase_return_atomic` `SECURITY DEFINER` execution for authorized roles, denial for cashier (returns) and cross-store/outsiders.
     - `SEC-03` & `SEC-07`: `post_sale_atomic` rejects inactive (`invited`) members under `service_role` and pre-validates cross-store `inventory_item_id` before locking.
     - `SEC-09` & Stage 6: `issue_offline_authorization_ticket` bounds/scope allowlist, pricing `store_id` immutability triggers, and complete offline ticket negative matrix.

---

## 3. Live PostgreSQL 17.12 / 19.0 Concurrency Suite (Pending Staging Execution)

`tests/staging/postgres-concurrency-integration.test.mjs` now includes **13 scenarios**, with **Scenarios 12 & 13** added for Phase 4.5:
- **Scenario 12:** Concurrent multi-PID `post_grn_receipt_atomic` — verifies `Conn 2` blocks on `Lock` in `pg_stat_activity` while `Conn 1` is uncommitted, returns `already_processed` after `Conn 1` commits, increments `current_stock_base` exactly once, and rejects cross-store `p_po_id` (`42501`).
- **Scenario 13:** Concurrent multi-PID `post_purchase_return_atomic` — verifies `Conn 2` blocks on `Lock` in `pg_stat_activity`, returns `already_processed` after `Conn 1` commits, decrements `current_stock_base` exactly once, and rejects cross-store `p_po_id` (`42501`).

### Command to Execute Against Staging PostgreSQL (17.12 / 19.0)
```bash
TEST_DATABASE_URL="postgres://postgres:<password>@<staging-host>:5432/<test-db>" \
  node tests/staging/postgres-concurrency-integration.test.mjs
```
