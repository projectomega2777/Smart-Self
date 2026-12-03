# STAGING_FINAL_PRIVILEGE_MATRIX.md

**Role:** Principal Database Security Auditor  
**Target:** Smart Self Staging (`upnyfzqdrbshmewceuyj`)  
**Source:** Supabase migration files (read-only inspection)  
**Status:** PRIVILEGE MATRIX — READ-ONLY DOCUMENTATION

---

## 1. METHOD

All 15 pending migration SQL files in `supabase/migrations/` were read in full. Every `GRANT`/`REVOKE` statement was extracted. No staging database was queried. No Supabase MCP was called. No credentials were exposed.

---

## 2. PRIVILEGE CATEGORIES

| Category | Meaning |
|---|---|
| Schema USAGE | Ability to resolve objects in a schema |
| Function EXECUTE | Ability to call a function (RPC) |
| Table privileges | SELECT, INSERT, UPDATE, DELETE, TRUNCATE on tables |
| RLS | Row Level Security policies evaluated at query time |

---

## 3. FUNCTION EXECUTE MATRIX (PUBLIC RPCs)

### 3.1 Final state after ALL 15 migrations (20261128 is last)

| RPC Function | anon EXECUTE | authenticated EXECUTE | service_role EXECUTE | Migration defining final state |
|---|---|---|---|---|
| `invite_store_member_by_email` | REVOKED | GRANTED | NOT GRANTED (only PUBLIC/anon/authenticated revoked) | 20261117 |
| `revoke_store_invitation` | REVOKED | GRANTED | NOT GRANTED | 20261117 |
| `my_store_invitations` | REVOKED | GRANTED | NOT GRANTED | 20261117 |
| `accept_store_invitation` | REVOKED | GRANTED | NOT GRANTED | 20261117 |
| `post_grn_receipt_atomic` | REVOKED | GRANTED | GRANTED | 20261128 (line 97-98) |
| `post_purchase_return_atomic` | REVOKED | GRANTED | GRANTED | 20261128 (line 100-101) |
| `issue_offline_authorization_ticket` | REVOKED | GRANTED | **REVOKED** | 20261128 (line 352-353) — REVOKED from service_role |
| `cancel_sale_atomic` | REVOKED | GRANTED | **REVOKED** | 20261128 (line 710-711) — REVOKED from service_role |
| `post_sale_atomic` | REVOKED | GRANTED | GRANTED | 20261128 (line 1661-1662) |

### 3.2 Contradictory claims resolved

| RPC | Earlier migration claimed | Final migration (20261128) | Resolution |
|---|---|---|---|
| `cancel_sale_atomic` | 20261127 line 303: GRANT to authenticated, service_role | 20261128 line 710: REVOKE from PUBLIC, anon, service_role; line 711: GRANT to authenticated only | **service_role does NOT have EXECUTE** — final state is authenticated-only |
| `issue_offline_authorization_ticket` | 20261124 line 305: GRANT to authenticated, service_role | 20261128 line 352: REVOKE from PUBLIC, anon, service_role; line 353: GRANT to authenticated only | **service_role does NOT have EXECUTE** — final state is authenticated-only |
| `post_sale_atomic` | 20261123 line 1149-1150: REVOKE from PUBLIC, anon | 20261128 line 1661: REVOKE from PUBLIC, anon; line 1662: GRANT to authenticated, service_role | **service_role HAS EXECUTE** — final state includes service_role |
| `post_grn_receipt_atomic` | No earlier grant to service_role visible | 20261128 line 98: GRANT to authenticated, service_role | **service_role HAS EXECUTE** |
| `post_purchase_return_atomic` | No earlier grant to service_role visible | 20261128 line 101: GRANT to authenticated, service_role | **service_role HAS EXECUTE** |

**Key finding:** `cancel_sale_atomic` and `issue_offline_authorization_ticket` are **authenticated-only** in the final state. service_role is explicitly REVOKED. `post_sale_atomic`, `post_grn_receipt_atomic`, `post_purchase_return_atomic` include service_role.

---

## 4. PRIVATE FUNCTION EXECUTE MATRIX

| Private Function | anon EXECUTE | authenticated EXECUTE | service_role EXECUTE | Notes |
|---|---|---|---|---|
| `private.is_store_owner(UUID)` | REVOKED | GRANTED | NOT GRANTED | RLS helper; callable via policy expressions |
| `private.is_store_member(UUID)` | REVOKED | GRANTED | NOT GRANTED | RLS helper |
| `private.has_store_role(UUID, TEXT[])` | REVOKED | GRANTED | NOT GRANTED | RLS helper |
| `private.member_current_email()` | REVOKED | GRANTED | NOT GRANTED | RLS helper |
| `private.hmac_sha256(bytea, bytea)` | REVOKED | REVOKED | NOT GRANTED | Crypto helper |
| `private.constant_time_equals(text, text)` | REVOKED | REVOKED | NOT GRANTED | Crypto helper |
| `private.get_or_create_signing_secret(UUID)` | REVOKED | REVOKED | NOT GRANTED | Crypto helper |
| `private.compute_ticket_signature(...)` | REVOKED | REVOKED | NOT GRANTED | Crypto helper |

---

## 5. SCHEMA USAGE MATRIX

| Schema | anon USAGE | authenticated USAGE | service_role USAGE | Source |
|---|---|---|---|---|
| `private` | REVOKED | REVOKED | GRANTED | 20261128 line 51-52 |
| `public` | (default) | (default) | (default) | Public schema default |

**Note:** 20261124 line 188 and 20261125 line 1452 GRANT USAGE ON SCHEMA private TO authenticated, but 20261128 line 51 REVOKEs it. Final state: authenticated does NOT have USAGE on private schema.

---

## 6. TABLE PRIVILEGE MATRIX (KEY TABLES)

| Table | anon | authenticated | service_role |
|---|---|---|---|
| `public.stores` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `public.store_members` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `public.store_invitations` | REVOKED ALL | SELECT | ALL |
| `public.inventory_items` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `public.sales` | REVOKED ALL | SELECT only | ALL |
| `public.sale_items` | REVOKED ALL | SELECT only | ALL |
| `public.stock_movements` | REVOKED ALL | SELECT only | ALL |
| `public.offline_authorization_tickets` | REVOKED ALL | SELECT only (no INSERT/UPDATE/DELETE) | ALL |
| `public.product_price_tiers` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `public.store_pricing_policies` | REVOKED ALL | SELECT, INSERT, UPDATE, DELETE | ALL |
| `private.store_security_settings` | REVOKED ALL | REVOKED ALL | ALL |
| `private.cancellation_idempotency` | REVOKED ALL | REVOKED ALL | ALL |

---

## 7. RLS SUMMARY

All public tables have RLS enabled. Sensitive tables (`sales`, `sale_items`, `stock_movements`, `offline_authorization_tickets`, `private.*`) have FORCE ROW LEVEL SECURITY.

---

## 8. CONCLUSION

service_role does **not** have EXECUTE on `cancel_sale_atomic` or `issue_offline_authorization_ticket` in the final migration state. These are authenticated-only RPCs. All other listed RPCs include service_role.
