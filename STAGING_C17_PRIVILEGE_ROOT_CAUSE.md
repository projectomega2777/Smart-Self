# STAGING_C17_PRIVILEGE_ROOT_CAUSE.md

**Role:** Principal PostgreSQL Security Engineer  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`) — tested on disposable PostgreSQL 17.12  
**Status:** C-17 PRIVILEGE ROOT-CAUSE ANALYSIS — COMPLETE  
**Date:** 2026-12-01  
**Restriction:** Disposable PostgreSQL 17 testing only. No staging or production access.

---

## 1. EXECUTIVE SUMMARY

**Root cause classification: B — Role membership / inherited privileges.**

The migration `20261128_phase_4_4_1_3_security_remediation.sql` line 710 explicitly revokes EXECUTE on `cancel_sale_atomic` from `service_role`. However, `service_role` is a PostgreSQL member role of `authenticated`, and `authenticated` holds a direct EXECUTE grant on the function. Because all roles have `rolinherit = t`, `service_role` inherits EXECUTE from `authenticated`. The `REVOKE FROM service_role` removes only direct privileges — it does not affect inherited privileges.

**Security impact: Mitigated.** The function body `cancel_sale_atomic` explicitly rejects `v_jwt_role = 'service_role'` callers with `SECURITY VIOLATION: Authenticated identity required to cancel sales` (line 421-425 of migration 20261128). This is defense-in-depth: even though `service_role` can technically invoke the function, the function body refuses service-role execution context.

---

## 2. EXACT FUNCTION SIGNATURE

| Property | Value |
|---|---|
| Schema | `public` |
| Function name | `cancel_sale_atomic` |
| Signature | `(p_store_id uuid, p_sale_id uuid, p_reason text, p_idempotency_key uuid)` |
| Return type | `jsonb` |
| Function owner | `postgres` |
| SECURITY DEFINER | `true` |
| search_path | `""` (pinned to empty string) |
| Volatility | `volatile` |
| Overloads | 1 (only this signature exists) |

---

## 3. DIRECT FUNCTION ACL

| Grantee | Privilege | Grantor |
|---|---|---|
| `postgres` (owner) | EXECUTE | `postgres` (implicit owner privilege) |
| `authenticated` | EXECUTE | `postgres` |

**No entry for `service_role`.** **No entry for `PUBLIC`.** (0 PUBLIC ACL entries confirmed.)

The direct ACL is `{postgres=X/postgres, authenticated=X/postgres}` where `X` = EXECUTE.

---

## 4. PUBLIC PRIVILEGE

**PUBLIC has no EXECUTE privilege.** There are zero ACL entries for PUBLIC (grantee oid = 0) on this function. Anonymous access is correctly denied.

---

## 5. ROLE MEMBERSHIP — THE ROOT CAUSE

| Member Role | Parent Role | Inherit |
|---|---|---|
| `service_role` | `anon` | Yes (`t`) |
| `service_role` | `authenticated` | Yes (`t`) |

**`service_role` inherits from `authenticated`.** Since `authenticated` has direct EXECUTE on `cancel_sale_atomic`, `service_role` effectively has EXECUTE through PostgreSQL role inheritance.

This is standard PostgreSQL behavior:
- All roles have `rolinherit = t`
- `REVOKE FROM service_role` removes only direct privileges granted TO `service_role`
- It does NOT remove privileges inherited through role membership from `authenticated`

---

## 6. SCHEMA USAGE

| Role | `public` USAGE | `private` USAGE |
|---|---|---|
| `service_role` | ✅ true | ✅ true |
| `authenticated` | ✅ true | ❌ false |
| `anon` | ✅ true | ❌ false |

`service_role` has USAGE on both `public` and `private` schemas. Schema USAGE is not a limiting factor here.

---

## 7. FUNCTION OVERLOADS

Only **one overload** exists:
- `cancel_sale_atomic(uuid, uuid, text, uuid)`

No signature mismatch — the migration REVOKE and the test target the same function.

---

## 8. DEFAULT PRIVILEGES

No default privilege entries exist (`pg_default_acl` is empty). Default privileges did not affect this function's ACL.

---

## 9. MIGRATION PRIVILEGE HISTORY (chronological)

| Migration | Statement | Effect on `cancel_sale_atomic` EXECUTE |
|---|---|---|
| `20261124_phase_4_4_security_hardening.sql` (line 532-533) | `REVOKE ALL ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated, service_role` | Grants direct EXECUTE to `service_role` |
| `20261126_phase_4_4_1_security_closure.sql` (line 440-441) | `REVOKE ALL ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated, service_role` | Re-grants direct EXECUTE to `service_role` |
| `20261127_phase_4_4_1_2_security_corrections.sql` (line 302-303) | `REVOKE ALL ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated, service_role` | Re-grants direct EXECUTE to `service_role` |
| `20261128_phase_4_4_1_3_security_remediation.sql` (line 710-711) | `REVOKE ALL ... FROM PUBLIC, anon, service_role; GRANT EXECUTE ... TO authenticated` | **Removes direct EXECUTE from `service_role`, but inherited EXECUTE from `authenticated` remains** |

The final migration correctly revokes direct EXECUTE from `service_role`, but because `service_role` is a member of `authenticated` (which retains EXECUTE), the effective privilege is still `true`.

---

## 10. EFFECTIVE PRIVILEGE RESULTS

| Check | Result | Explanation |
|---|---|---|
| Direct ACL has `service_role` EXECUTE | `false` | No direct entry |
| Direct ACL has `PUBLIC` EXECUTE | `false` | 0 PUBLIC entries |
| `has_function_privilege('service_role', ..., 'EXECUTE')` | `true` | Inherited from `authenticated` |
| `has_function_privilege('authenticated', ..., 'EXECUTE')` | `true` | Direct grant |
| `has_function_privilege('anon', ..., 'EXECUTE')` | `false` | No direct grant, not member of authenticated |
| `has_function_privilege('test_service', ..., 'EXECUTE')` | `true` | `test_service` inherits from `service_role` which inherits from `authenticated` |
| Actual function call as `test_service` | `ERROR: Authenticated identity required` | Function body rejects service_role callers (defense-in-depth) |

---

## 11. ROOT-CAUSE CLASSIFICATION

**Classification: B — Role membership / inherited privileges.**

- ✅ Not A (PUBLIC privilege inheritance) — PUBLIC has no ACL entry
- ✅ **B (Role membership/inherited privileges)** — `service_role` is a member of `authenticated` which has direct EXECUTE
- ✅ Not C (incorrect function signature) — single overload, signature matches
- ✅ Not D (migration ordering) — final migration (20261128) correctly revokes direct EXECUTE
- ✅ Not E (incorrect test setup) — test targets correct signature
- ✅ Not F (other documented behavior) — explained by standard PostgreSQL role inheritance

**Multiple causes: No.** Single cause identified: role membership inheritance.

---

## 12. PROPOSED REMEDIATION

### Option 1: Accept current state (recommended)

The function body `cancel_sale_atomic` already contains defense-in-depth:
```sql
IF v_jwt_role = 'service_role' OR ... THEN
    RAISE EXCEPTION 'Security Violation: Authenticated identity required to cancel sales';
```

Even though `service_role` can technically invoke the function (through inherited EXECUTE), the function body rejects service-role execution context. The migration's intent (service_role cannot cancel sales) is enforced at the function-body level.

**Pros:** No migration changes needed, no risk of breaking other functionality.
**Cons:** Direct ACL shows `service_role` without EXECUTE, but effective privilege is `true` — potential confusion for auditors.

### Option 2: Remove `service_role` from `authenticated` membership

Would prevent inheritance but is a major architectural change affecting all functions where `authenticated` has EXECUTE and `service_role` should not.

**Pros:** Clean separation.
**Cons:** Broad impact, may break service_role access to other intentionally-shared functions.

### Option 3: Add explicit `auth.role()` check at function entry

Already present in the function body. No additional change needed.

**Recommended: Option 1.** The C-17 finding is a documentation/auditing clarity issue, not a security gap. The function's internal identity check enforces the intended security boundary.

No migration file modification is proposed. The migration's REVOKE statement correctly removes direct EXECUTE from `service_role`; the inherited privilege is a standard PostgreSQL behavior that is mitigated by the function body's identity check.

---

## 13. REMAINING UNCERTAINTIES

None identified. Root cause is fully explained by standard PostgreSQL role inheritance.

---

## 14. EVIDENCE FILES

- Investigation SQL: `c17_investigation.sql` (workspace root)
- Regression tests: `STAGING_C17_REGRESSION_TESTS.sql`
