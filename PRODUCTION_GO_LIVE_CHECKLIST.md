# KiranaAssist — Production Go-Live Checklist & Runbook

**Audit Date:** November 22, 2026  
**Auditor:** Independent Principal Software Architect & Reliability Engineer  
**Classification:** OPERATIONAL DEPLOYMENT RUNBOOK  

---

## 1. Pre-Deployment Automated Verification Gates

Every release candidate must pass all automated quality gates before artifact promotion:

- [x] **Static Type Check:**
  ```bash
  npx tsc --noEmit
  ```
  *Requirement:* Exit code 0, 0 type errors. (Verified: PASSED)
- [x] **Adversarial Security & Android Tests:**
  ```bash
  npm test
  ```
  *Requirement:* 131/131 tests passed. (Verified: PASSED)
- [x] **Spoken Hindi & English Voice Parsing Tests:**
  ```bash
  npm run test:voice
  ```
  *Requirement:* 13/13 tests passed. (Verified: PASSED)
- [x] **Inventory & Pricing Integrity Tests:**
  ```bash
  npm run test:inventory
  ```
  *Requirement:* 129/129 tests passed. (Verified: PASSED)
- [x] **Production Static HTML Export Build:**
  ```bash
  npm run build
  ```
  *Requirement:* Exit code 0, 20/20 static pages exported to `out/`. (Verified: PASSED)

---

## 2. Supabase Production Database Migration Protocol

When promoting database migrations to a live Supabase production project, apply the SQL files in **strict chronological order**:

```
1. supabase/schema.sql                                    (Base public schema)
2. supabase/migrations/20261109_production_hardened_rls.sql
3. supabase/migrations/20261111_secure_rls_remediation.sql (Private schema & RLS policies)
4. supabase/migrations/20261115_purchases_module.sql       (PO, GRN, Invoices, Payments)
5. supabase/migrations/20261116_member_management.sql      (Store Members & Invitations)
6. supabase/migrations/20261117_member_security_remediation.sql
7. supabase/migrations/20261119_unit_aware_foundation.sql  (Canonical unit conversions)
8. supabase/migrations/20261119_procurement_grn_unit_aware.sql
9. supabase/migrations/20261120_pos_smart_billing_unit_aware.sql
10. supabase/migrations/20261120_tiered_pricing_engine.sql (Price tiers & policies)
11. supabase/migrations/20261122_phase4_1_architecture_hardening.sql
12. supabase/migrations/20261122_phase4_2_pricing_offline_hardening.sql
13. supabase/migrations/20261123_phase4_3_final_security_hardening.sql (Offline tickets, immutability)
```

### Critical DB Migration Rules
- Execute migrations inside explicit transaction blocks (`BEGIN; ... COMMIT;`).
- Verify that `GRANT USAGE ON SCHEMA private` is NEVER granted to `anon` or `authenticated`.
- Verify that `REVOKE ALL ON TABLE private.store_security_settings FROM PUBLIC, anon, authenticated` is active.
- Verify `ENABLE ROW LEVEL SECURITY` on all 19 public tables.

---

## 3. Production Environment & Secrets Configuration

Configure the production deployment environment (e.g. Vercel, Supabase, GitHub Actions CI):

| Environment Variable | Allowed Environments | Purpose | Security Rule |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Client & Build | Supabase API Gateway URL | Publicly bundled; HTTPS only |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client & Build | PostgREST Anon API Key | Publicly bundled; constrained by RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | **SERVER CI / DB ONLY** | Admin migrations / tests | **NEVER expose in client or `.env.local`** |
| `KEYSTORE_PATH` | CI Release Runner | Android signing keystore file | Stored as base64 secret in CI runner |
| `KEYSTORE_PASSWORD` | CI Release Runner | Keystore unlock password | Injected via secure CI secret |
| `KEY_ALIAS` | CI Release Runner | Keystore key alias | Configured in CI secret |
| `KEY_PASSWORD` | CI Release Runner | Key unlock password | Injected via secure CI secret |

---

## 4. Android Release Build & Signing Runbook

Execute in a containerized CI environment with JDK 17 and Android SDK Platform 34:

### Step 1: Export Web Assets and Sync Capacitor
```bash
cross-env BUILD_TARGET=android npm run build
npx cap sync android
```

### Step 2: Build Android App Bundle (.aab)
```bash
cd android
./gradlew bundleRelease
```
*Expected Output:* `android/app/build/outputs/bundle/release/app-release.aab`

### Step 3: Verify APK / AAB Signature
```bash
jarsigner -verify -verbose -certs app-release.aab
```

---

## 5. Google Play Console Pre-Launch Checklist

- [ ] **Target API Level:** Confirmed Target SDK 34 (Android 14).
- [ ] **Package Name:** `com.kiranaassist.app` (matches appId and manifest).
- [ ] **Version Bump:** `versionCode 2`, `versionName 1.1.1` (increment per release).
- [ ] **Exact Alarm Policy Resolution:** Remove `SCHEDULE_EXACT_ALARM` from `AndroidManifest.xml` prior to Play Store submission (Finding AND-03).
- [ ] **Privacy Policy URL:** Publicly accessible URL (e.g. `https://kiranaassist.app/privacy`).
- [ ] **Account Deletion URL:** Publicly accessible self-service deletion link (e.g. `https://kiranaassist.app/account/delete`).
- [ ] **Data Safety Declarations:**
  - Data collected: User Account Info (Email), Store Inventory (Product names, prices), Transaction logs.
  - Encryption in transit: Yes (HTTPS / TLS 1.3).
  - Data sharing with third parties: No.
  - Camera usage: Used exclusively for on-device barcode/label scanning; images are not retained or transferred to external servers.

---

## 6. Post-Deployment Smoke Test Protocol

Immediately following production deployment, execute the following verification steps on a staging or test merchant account:

1. **Authentication Flow:**
   - Sign up with a new email and password.
   - Verify confirmation email or auto-confirmation.
   - Verify session survives page reload and app restart.
2. **Store Initialization:**
   - Create a test store ("Verification Kirana").
   - Confirm owner role assigned in `store_members`.
3. **Inventory Management:**
   - Add a test item (e.g. "Tata Salt 1kg", selling price ₹28, cost price ₹24, unit `kg`).
   - Confirm local cache updates instantly.
   - Confirm cloud sync updates `public.inventory_items`.
4. **Offline POS Transaction:**
   - Toggle device to Airplane mode (offline).
   - Add 1 kg Tata Salt to cart.
   - Complete checkout via Cash.
   - Verify inventory decrements locally to 49 kg.
   - Re-enable network connectivity.
   - Verify `MutationQueue` flushes mutation, and `public.sales` record is created.
5. **Security Immutability Check:**
   - Attempt to edit the completed sale total amount.
   - Verify error notice and immutable transaction status.

---

## 7. Incident Response & Rollback Runbook

### Scenario A: Critical Frontend / Web Client Bug
- **Remediation:** Roll back Vercel/hosting deployment to the previous immutable deployment commit in the dashboard (`Deployments -> Promote to Production`).
- **Capacitor Android Rollback:** In Google Play Console, use Staged Rollouts to halt the current release and roll back to previous `versionCode`.

### Scenario B: Database Constraint Conflict
- **Diagnosis:** Check `MutationQueue` for failed mutations with status `FAILED`.
- **Remediation:** Review error SQLSTATE (`23514` constraint or `42501` auth). If caused by a misconfigured store policy (e.g. too restrictive cashier discount limit), update `public.store_pricing_policies` via authenticated owner dashboard. Re-run `mutationQueue.retryFailed()`.
