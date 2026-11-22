# KiranaAssist — Phase 4.4.1 Security & Reliability Findings Register

**Status:** ALL FINDINGS RESOLVED (1 Concurrency Limitation Formally Documented)  
**Date:** 2026-11-22  
**Branch:** `phase-4.4.1-security-remediation`  

---

## Findings Matrix

| Finding ID | Severity | Affected Area / Function | Root Cause | Required Correction | Regression Test | Verification Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-4.4.1-01** | Critical | `issue_offline_authorization_ticket` | Unauthenticated callers or anonymous roles could invoke ticket issuance or bypass identity checks | Require verified `auth.uid()`, derive roles strictly from DB membership, restrict to owner/manager | Scope A: `A1`, `A2` | **PASS** |
| **SEC-4.4.1-02** | High | `public.offline_authorization_tickets` | Direct SELECT/INSERT/UPDATE grants on table allowed client ticket exfiltration | Revoke all grants from client roles; enforce issuance strictly via RPC | Scope A: `A3` | **PASS** |
| **SEC-4.4.1-03** | High | `post_sale_atomic` / Offline tickets | Missing or unverified device binding and ticket signatures during offline redemption | Verify device ID, ticket ID, expiry, nonce, and HMAC-SHA256 signature against DB record | Scope A: `A4` | **PASS** |
| **SEC-4.4.1-04** | Critical | `post_sale_atomic` / Pricing Overrides | Cashiers could submit forged `override_by = manager_id` to bypass discount limits | Compare `override_by` with authenticated `auth.uid()`; derive role from DB membership | Scope B: `B1`, `B2` | **PASS** |
| **SEC-4.4.1-05** | High | `post_sale_atomic` / Custom Items | Custom items allowed manual price overrides without manager authorization or policy check | Apply identical manager-role authorization and audit requirements to custom items | Scope B: `B3` | **PASS** |
| **SEC-4.4.1-06** | Medium | `PricingEngine` / Reason validation | Cashiers could submit single-letter or empty reasons for manual price overrides | Enforce minimum 5-character reason length across TypeScript and PostgreSQL | Scope B: `B4` | **PASS** |
| **SEC-4.4.1-07** | High | `post_sale_atomic` & `PricingEngine` | Missing store pricing policy row allowed cashier overrides or caused undefined behavior | Fail closed: deny unprivileged cashier overrides when policy is missing (error 42501 / 23514) | Scope B: `B5` | **PASS** |
| **SEC-4.4.1-08** | High | `MutationQueue.processQueue` | Concurrent executions of `processQueue` could trigger race conditions or duplicate sync calls | Add in-flight execution promise lock (`processingPromise`) to serialize processing | Scope C: `C1` | **PASS** |
| **SEC-4.4.1-09** | Medium | `MutationQueue.processQueue` | Mutations enqueued during active queue processing were not picked up until next trigger | Re-read queue dynamically from storage on each loop iteration | Scope C: `C2` | **PASS** |
| **SEC-4.4.1-10** | Medium | `MutationQueue` RPC Contract | Non-standard RPC status responses were treated as successful completions | Enforce explicit status contract (`status === 'success'` or `'already_processed'`) | Scope C: `C3`, `C4` | **PASS** |
| **SEC-4.4.1-11** | High | `SalesService.reconcileFailedOfflineSale` | Failed local stock rollback threw uncaught exception, losing local failure evidence | Catch rollback error, log, and preserve failed sale record and error log in storage | Scope C: `C5` | **PASS** |
| **SEC-4.4.1-12** | High | Database Concurrency | PGlite in-process single-threaded WASM execution cannot test true multi-session concurrency | Document architectural limitation; declare formal status | Scope D: `D1` | **NOT VERIFIED — independent PostgreSQL session testing unavailable** |
| **SEC-4.4.1-13** | High | `pg_policies` / `sales`, `sale_items` | Leftover legacy permissive policies widened table access via PostgreSQL OR semantics | Drop legacy permissive insert/delete policies on `sales` and `sale_items` | Scope E: `E4` | **PASS** |
| **SEC-4.4.1-14** | High | `private.cancellation_idempotency` | Idempotency table lacked explicit RLS enablement and force configuration | `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, `REVOKE ALL` | Scope E: `E4` | **PASS** |
| **SEC-4.4.1-15** | Critical | `cancel_sale_atomic` | Reusing cancellation idempotency key for a different sale could cause inconsistent state | Check sale binding on unique conflict; raise error `23505` if key belongs to another sale | Scope F: `F4` | **PASS** |
| **SEC-4.4.1-16** | High | `cancel_sale_atomic` | Modifying cancellation provenance columns (`cancel_reason`, `cancelled_by`) after cancellation | Enforce immutability trigger `prevent_sale_header_modification` (error `23514`) | Scope F: `F5` | **PASS** |
| **SEC-4.4.1-17** | High | `cancel_sale_atomic` | Missing inventory items during cancellation could leave sale marked cancelled without stock restitution | Fail explicitly and roll back transaction with error code `02000` | Scope F: `F6` | **PASS** |
| **SEC-4.4.1-18** | High | `post_sale_atomic` & `SalesService` | Unlinked custom items using package units (`pack`, `box`, `bag`, `pouch`) without catalog definition | Reject package units for custom items; require catalog backing (error `23514`) | Scope G: `G1` | **PASS** |
| **SEC-4.4.1-19** | High | `post_sale_atomic` | Client-supplied unit conversion factors deviating from catalog `pack_size_base` | Authoritatively derive conversion factors from catalog; reject deviations (error `23514`) | Scope G: `G2`, `G3` | **PASS** |
| **SEC-4.4.1-20** | Medium | Presentation Layer / Currency | Inconsistent currency formatting (dropping paise, dollar sign icons, unrounded floats) | Centralize in `src/lib/currency.ts` (`formatINR`, integer paise arithmetic) | Scope H: `H1`-`H4` | **PASS** |

---

## Detailed Finding Explanations

### SEC-4.4.1-01 & SEC-4.4.1-02: Offline Authorization Ticket Hardening
- **Root Cause:** Prior implementation permitted unauthenticated calls or assumed `CURRENT_USER = 'anon'` was the only non-privileged role. Direct SELECT/INSERT grants on `offline_authorization_tickets` exposed nonces and signatures.
- **Remediation:** Removed anonymous fallback. Added strict `auth.uid()` validation. Derived store manager/owner authorization strictly from database membership (`private.is_store_owner` / `private.has_store_role`). Revoked table access from all non-superuser roles.

### SEC-4.4.1-04 & SEC-4.4.1-05: Pricing Override Impersonation Protection
- **Root Cause:** The database RPC accepted client-supplied `override_by` without verifying that it matched the caller. Cashiers could submit manager IDs to grant themselves unauthorized discounts.
- **Remediation:** Strict server-side verification: `IF p_override_by IS DISTINCT FROM v_caller_id THEN RAISE EXCEPTION 'Security Violation: Forged override_by' USING ERRCODE = '42501'`. Custom items are subjected to the exact same check.

### SEC-4.4.1-08: Offline Queue Concurrency Lock
- **Root Cause:** Rapid succession of mutations or concurrent background events could invoke `processQueue()` concurrently, leading to overlapping HTTP/RPC calls and duplicate processing attempts.
- **Remediation:** Serialized processing through `processingPromise`. Subsequent calls await the active execution promise rather than starting a parallel worker loop.

### SEC-4.4.1-12: Database Concurrency Multi-Session Testing
- **Root Cause:** Automated testing environment runs on `@electric-sql/pglite` (WebAssembly in-process PostgreSQL). PGlite is inherently single-threaded and cannot execute truly concurrent database sessions.
- **Remediation:** Formally declared `NOT VERIFIED — independent PostgreSQL session testing unavailable`. Structural protections (`FOR UPDATE` ordering, unique constraint conflict handlers) implemented in SQL.

### SEC-4.4.1-15 & SEC-4.4.1-17: Sale Cancellation Atomicity & Missing Items Rollback
- **Root Cause:** Reusing an idempotency key across different sales was not explicitly rejected. If an inventory item was missing during cancellation restitution, the sale could be marked cancelled without completing stock restoration.
- **Remediation:** On idempotency key conflict, re-read `private.cancellation_idempotency` and raise `23505` if the key is bound to another sale. If any inventory item row is missing during stock restitution, raise `02000` to roll back the entire transaction.
