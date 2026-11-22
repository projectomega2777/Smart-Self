import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const WORKSPACE = process.cwd();
const schemaSql = fs.readFileSync(
  path.join(WORKSPACE, 'supabase', 'schema.sql'),
  'utf8'
);
const rlsSql = fs.readFileSync(
  path.join(WORKSPACE, 'supabase', 'migrations', '20261111_secure_rls_remediation.sql'),
  'utf8'
);
const memberSql = fs.readFileSync(
  path.join(WORKSPACE, 'supabase', 'migrations', '20261116_member_management.sql'),
  'utf8'
);

const OWNER_A = '11111111-1111-4111-8111-111111111111';
const MANAGER_A = '22222222-2222-4222-8222-222222222222';
const STAFF_A = '33333333-3333-4333-8333-333333333333';
const INVITEE = '44444444-4444-4444-8444-444444444444';
const OWNER_B = '55555555-5555-4555-8555-555555555555';
const CROSS_MEMBER = '66666666-6666-4666-8666-666666666666';
const REVOKEE = '77777777-7777-4777-8777-777777777777';

const STORE_A = 'a1111111-1111-4111-8111-111111111111';
const STORE_B = 'b2222222-2222-4222-8222-222222222222';

let db;

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
}

function policyStatements(sql) {
  return [...stripSqlComments(sql).matchAll(/CREATE\s+POLICY[\s\S]*?;/gi)].map(
    (match) => match[0]
  );
}

async function resetToAdmin() {
  await db.exec('RESET ROLE;');
}

async function asUser(userId, fn) {
  await resetToAdmin();
  if (userId === null) {
    await db.exec("SET ROLE anon; SET request.jwt.claim.sub = '';");
  } else {
    await db.exec(
      `SET ROLE authenticated; SET request.jwt.claim.sub = '${userId}';`
    );
  }
  try {
    return await fn();
  } finally {
    await resetToAdmin();
  }
}

async function asServiceRole(fn) {
  await resetToAdmin();
  await db.exec('SET ROLE service_role;');
  try {
    return await fn();
  } finally {
    await resetToAdmin();
  }
}

async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

async function expectDenied(promise, pattern = /permission denied|row-level security|only the store owner|primary store owner|invalid|already|not found/i) {
  try {
    await promise;
    assert.fail('Expected the operation to be denied, but it succeeded');
  } catch (error) {
    if (error?.code === 'ERR_ASSERTION') throw error;
    assert.match(String(error.message), pattern);
  }
}

before(async () => {
  db = new PGlite();

  // Minimal Supabase-compatible prelude. `email` is required by the member
  // RPCs because invitation ownership is derived from auth.users, never from
  // client-supplied data.
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;

    CREATE SCHEMA auth;
    CREATE TABLE auth.users (
      id UUID PRIMARY KEY,
      email TEXT,
      raw_user_meta_data JSONB NOT NULL DEFAULT '{}'::jsonb
    );

    CREATE FUNCTION auth.uid()
    RETURNS UUID
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
    $$;
  `);

  await db.exec(schemaSql);
  await db.exec(rlsSql);
  await db.exec(memberSql);
  await db.exec(memberSql); // proves the staged migration is re-runnable

  // Remove the anonymous demo seed so the fixture is deterministic.
  await db.exec(`DELETE FROM public.stores WHERE owner_id IS NULL;`);

  await db.exec(`
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
      ('${OWNER_A}', 'owner-a@example.com', '{"full_name":"Owner A"}'),
      ('${MANAGER_A}', 'manager-a@example.com', '{"full_name":"Manager A"}'),
      ('${STAFF_A}', 'staff-a@example.com', '{"full_name":"Staff A"}'),
      ('${INVITEE}', 'invitee@example.com', '{"full_name":"Invitee"}'),
      ('${OWNER_B}', 'owner-b@example.com', '{"full_name":"Owner B"}'),
      ('${CROSS_MEMBER}', 'cross-member@example.com', '{"full_name":"Cross Member"}'),
      ('${REVOKEE}', 'revokee@example.com', '{"full_name":"Revokee"}');

    INSERT INTO public.stores (id, owner_id, name, owner_name, phone) VALUES
      ('${STORE_A}', '${OWNER_A}', 'Store A', 'Owner A', '+910000000001'),
      ('${STORE_B}', '${OWNER_B}', 'Store B', 'Owner B', '+910000000002');

    INSERT INTO public.store_members (store_id, user_id, role, email, status) VALUES
      ('${STORE_A}', '${OWNER_A}', 'owner', 'owner-a@example.com', 'active'),
      ('${STORE_A}', '${MANAGER_A}', 'manager', 'manager-a@example.com', 'active'),
      ('${STORE_A}', '${STAFF_A}', 'staff', 'staff-a@example.com', 'active'),
      ('${STORE_B}', '${OWNER_B}', 'owner', 'owner-b@example.com', 'active'),
      ('${STORE_B}', '${CROSS_MEMBER}', 'cashier', 'cross-member@example.com', 'active');
  `);
});

after(async () => {
  if (db) await db.close();
});

// ── Static SQL review ─────────────────────────────────────────────────────

test('STATIC: member migration adds only authenticated policies and no permissive rule', () => {
  const policies = policyStatements(memberSql);
  assert.equal(policies.length, 4, 'expected three invitation policies and one member delete policy');
  const invitationPolicies = policies.filter((statement) =>
    /ON\s+public\.store_invitations/i.test(statement)
  );
  assert.equal(invitationPolicies.length, 3, 'expected three store_invitations policies');
  for (const statement of policies) {
    assert.match(statement, /TO\s+authenticated/i);
    assert.doesNotMatch(statement, /USING\s*\(\s*true\s*\)/i);
    assert.doesNotMatch(statement, /WITH\s+CHECK\s*\(\s*true\s*\)/i);
    assert.doesNotMatch(statement, /\bFOR\s+ALL\b/i);
  }

  assert.match(
    memberSql,
    /CREATE POLICY "store_members_delete_policy"[\s\S]*?USING\s*\(\s*private\.is_store_owner\(store_id\)\s*\)/i,
    'member deletion must be owner-only'
  );
  assert.doesNotMatch(
    memberSql,
    /store_members_delete_policy[\s\S]*?user_id\s*=\s*auth\.uid\(\)/i,
    'employees must no longer remove their own membership'
  );
});

test('STATIC: invitation writes are RPC-only and privileged grants are minimal', () => {
  const executable = stripSqlComments(memberSql);

  assert.match(
    executable,
    /REVOKE ALL ON TABLE public\.store_invitations\s+FROM PUBLIC, anon, authenticated/i
  );
  assert.match(
    executable,
    /GRANT SELECT ON TABLE public\.store_invitations TO authenticated/i
  );
  assert.doesNotMatch(
    executable,
    /GRANT (?:INSERT|UPDATE|DELETE|ALL) ON TABLE public\.store_invitations TO authenticated/i
  );

  for (const signature of [
    'public.invite_store_member_by_email\\(UUID, TEXT, TEXT\\)',
    'public.revoke_store_invitation\\(UUID\\)',
    'public.my_store_invitations\\(\\)',
    'public.accept_store_invitation\\(UUID\\)',
  ]) {
    assert.match(
      executable,
      new RegExp(`GRANT EXECUTE ON FUNCTION ${signature}\\s+TO authenticated`, 'i'),
      `missing authenticated execute grant for ${signature}`
    );
    assert.match(
      executable,
      new RegExp(`REVOKE ALL ON FUNCTION ${signature}\\s+FROM PUBLIC, anon, authenticated`, 'i'),
      `missing revoke for ${signature}`
    );
  }

  assert.doesNotMatch(
    executable,
    /SUPABASE_SERVICE|SERVICE_ROLE_KEY|eyJhbGciOi/i,
    'no service-role credential is embedded'
  );
  const securityDefinerBlocks = executable.match(
    /SECURITY DEFINER[\s\S]*?\$\$;/g
  );
  assert.ok(securityDefinerBlocks);
  for (const block of securityDefinerBlocks) {
    assert.match(block, /SET search_path = ''/i, 'SECURITY DEFINER must pin search_path');
  }
});

// ── Catalog and privileges ────────────────────────────────────────────────

test('DATABASE: RLS, columns, constraints and triggers are installed', async () => {
  await resetToAdmin();

  const tables = await rows(`
    SELECT relname, relrowsecurity
      FROM pg_class
     WHERE relname IN ('store_members', 'store_invitations')
       AND relnamespace = 'public'::regnamespace
     ORDER BY relname
  `);
  assert.equal(tables.length, 2);
  for (const table of tables) {
    assert.equal(table.relrowsecurity, true, `${table.relname} must enable RLS`);
  }

  const columns = await rows(`
    SELECT column_name, is_nullable, column_default
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'store_members'
       AND column_name IN ('email', 'display_name', 'status')
     ORDER BY column_name
  `);
  assert.deepEqual(
    columns.map((column) => column.column_name),
    ['display_name', 'email', 'status']
  );
  assert.equal(columns.find((column) => column.column_name === 'status').is_nullable, 'NO');

  const triggers = await rows(`
    SELECT tgname
      FROM pg_trigger
     WHERE tgrelid = 'public.store_members'::regclass
       AND NOT tgisinternal
     ORDER BY tgname
  `);
  assert.deepEqual(
    triggers.map((trigger) => trigger.tgname),
    ['trg_guard_store_membership_delete', 'trg_guard_store_membership_update']
  );

  const indexes = await rows(`
    SELECT indexname
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'store_invitations'
  `);
  const indexNames = indexes.map((index) => index.indexname);
  assert.ok(indexNames.includes('store_invitations_pending_email_idx'));
  assert.ok(indexNames.includes('store_invitations_store_status_idx'));
});

test('DATABASE: table grants and RPC execution are least-privilege', async () => {
  await resetToAdmin();

  const privileges = await rows(`
    SELECT
      has_table_privilege('authenticated', 'public.store_invitations', 'SELECT') AS auth_select,
      has_table_privilege('authenticated', 'public.store_invitations', 'INSERT') AS auth_insert,
      has_table_privilege('authenticated', 'public.store_invitations', 'UPDATE') AS auth_update,
      has_table_privilege('authenticated', 'public.store_invitations', 'DELETE') AS auth_delete,
      has_table_privilege('anon', 'public.store_invitations', 'SELECT') AS anon_select,
      has_function_privilege('authenticated', 'public.invite_store_member_by_email(uuid,text,text)', 'EXECUTE') AS auth_invite,
      has_function_privilege('authenticated', 'public.accept_store_invitation(uuid)', 'EXECUTE') AS auth_accept,
      has_function_privilege('authenticated', 'public.my_store_invitations()', 'EXECUTE') AS auth_inbox,
      has_function_privilege('authenticated', 'public.revoke_store_invitation(uuid)', 'EXECUTE') AS auth_revoke,
      has_function_privilege('anon', 'public.invite_store_member_by_email(uuid,text,text)', 'EXECUTE') AS anon_invite,
      has_function_privilege('anon', 'public.accept_store_invitation(uuid)', 'EXECUTE') AS anon_accept
  `);

  assert.equal(privileges[0].auth_select, true);
  assert.equal(privileges[0].auth_insert, false);
  assert.equal(privileges[0].auth_update, false);
  assert.equal(privileges[0].auth_delete, false);
  assert.equal(privileges[0].anon_select, false);
  assert.equal(privileges[0].auth_invite, true);
  assert.equal(privileges[0].auth_accept, true);
  assert.equal(privileges[0].auth_inbox, true);
  assert.equal(privileges[0].auth_revoke, true);
  assert.equal(privileges[0].anon_invite, false);
  assert.equal(privileges[0].anon_accept, false);
});

// ── Invitations ───────────────────────────────────────────────────────────

test('INVITE: owner creates a normalized pending invitation', async () => {
  const created = await asUser(OWNER_A, async () =>
    rows(
      `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
      [STORE_A, '  INVITEE@Example.COM ', 'cashier']
    )
  );

  assert.equal(created.length, 1);
  assert.equal(created[0].email, 'invitee@example.com');
  assert.equal(created[0].role, 'cashier');
  assert.equal(created[0].status, 'pending');
  assert.equal(created[0].store_id, STORE_A);
  assert.equal(created[0].invited_by, OWNER_A);
  assert.ok(created[0].expires_at > created[0].created_at);
});

test('INVITE: repeated pending invitations reuse the row and update the role', async () => {
  const result = await asUser(OWNER_A, async () =>
    rows(
      `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
      [STORE_A, 'invitee@example.com', 'manager']
    )
  );

  assert.equal(result.length, 1);
  assert.equal(result[0].role, 'manager');

  const count = await rows(
    `SELECT count(*)::int AS total FROM public.store_invitations
      WHERE store_id = $1 AND email = $2 AND status = 'pending'`,
    [STORE_A, 'invitee@example.com']
  );
  assert.equal(count[0].total, 1);
});

test('INVITE: non-owners, other tenants and unauthenticated callers are denied', async () => {
  await asUser(MANAGER_A, async () => {
    await expectDenied(
      rows(
        `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
        [STORE_A, 'blocked@example.com', 'staff']
      ),
      /only the store owner/i
    );
  });

  await asUser(OWNER_B, async () => {
    await expectDenied(
      rows(
        `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
        [STORE_A, 'blocked@example.com', 'staff']
      ),
      /only the store owner/i
    );
  });

  await asUser(null, async () => {
    await expectDenied(
      rows(
        `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
        [STORE_A, 'blocked@example.com', 'staff']
      ),
      /permission denied/i
    );
  });
});

test('INVITE: invalid email, invalid role and existing identities are rejected', async () => {
  await asUser(OWNER_A, async () => {
    await expectDenied(
      rows(
        `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
        [STORE_A, 'not-an-email', 'staff']
      ),
      /valid email/i
    );

    await expectDenied(
      rows(
        `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
        [STORE_A, 'valid@example.com', 'superadmin']
      ),
      /valid member role/i
    );

    await expectDenied(
      rows(
        `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
        [STORE_A, 'owner-a@example.com', 'staff']
      ),
      /primary store owner/i
    );

    await expectDenied(
      rows(
        `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
        [STORE_A, 'manager-a@example.com', 'staff']
      ),
      /already a member/i
    );
  });
});

test('RLS: only the owner or the addressed invitee can read an invitation', async () => {
  const ownerRows = await asUser(OWNER_A, async () =>
    rows(`SELECT email FROM public.store_invitations WHERE store_id = $1`, [
      STORE_A,
    ])
  );
  assert.equal(ownerRows.length, 1);

  const inviteeRows = await asUser(INVITEE, async () =>
    rows(`SELECT email FROM public.store_invitations`)
  );
  assert.deepEqual(inviteeRows.map((row) => row.email), ['invitee@example.com']);

  const managerRows = await asUser(MANAGER_A, async () =>
    rows(`SELECT email FROM public.store_invitations`)
  );
  assert.deepEqual(managerRows, []);

  const otherOwnerRows = await asUser(OWNER_B, async () =>
    rows(`SELECT email FROM public.store_invitations`)
  );
  assert.deepEqual(otherOwnerRows, []);
});

test('INBOX: my_store_invitations derives the caller email from auth.users', async () => {
  const inbox = await asUser(INVITEE, async () =>
    rows(`SELECT * FROM public.my_store_invitations()`)
  );
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].store_id, STORE_A);
  assert.equal(inbox[0].store_name, 'Store A');
  assert.equal(inbox[0].role, 'manager');
  assert.equal(inbox[0].invited_by_name, 'Owner A');

  const managerInbox = await asUser(MANAGER_A, async () =>
    rows(`SELECT * FROM public.my_store_invitations()`)
  );
  assert.deepEqual(managerInbox, []);

  await asUser(null, async () => {
    await expectDenied(
      rows(`SELECT * FROM public.my_store_invitations()`),
      /permission denied/i
    );
  });
});

test('ACCEPT: only the addressed email can accept, and only for the invited store', async () => {
  const invitation = await rows(
    `SELECT id FROM public.store_invitations
      WHERE store_id = $1 AND email = $2 AND status = 'pending'`,
    [STORE_A, 'invitee@example.com']
  );
  assert.equal(invitation.length, 1);

  await asUser(OWNER_B, async () => {
    await expectDenied(
      rows(`SELECT public.accept_store_invitation($1)`, [invitation[0].id]),
      /not found or expired/i
    );
  });

  const accepted = await asUser(INVITEE, async () =>
    rows(`SELECT public.accept_store_invitation($1) AS result`, [
      invitation[0].id,
    ])
  );
  assert.equal(accepted[0].result.store_id, STORE_A);
  assert.equal(accepted[0].result.role, 'manager');

  const membership = await rows(
    `SELECT store_id, role, email, status
       FROM public.store_members
      WHERE user_id = $1`,
    [INVITEE]
  );
  assert.deepEqual(membership, [
    {
      store_id: STORE_A,
      role: 'manager',
      email: 'invitee@example.com',
      status: 'active',
    },
  ]);

  const status = await rows(
    `SELECT status, accepted_by FROM public.store_invitations WHERE id = $1`,
    [invitation[0].id]
  );
  assert.equal(status[0].status, 'accepted');
  assert.equal(status[0].accepted_by, INVITEE);

  await asUser(INVITEE, async () => {
    await expectDenied(
      rows(`SELECT public.accept_store_invitation($1)`, [invitation[0].id]),
      /not found or expired/i
    );
  });
});

test('ACCEPT: accepting a second store does not demote an existing membership', async () => {
  const invitation = await asUser(OWNER_A, async () =>
    rows(
      `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
      [STORE_A, 'cross-member@example.com', 'staff']
    )
  );

  await asUser(CROSS_MEMBER, async () => {
    const result = await rows(`SELECT public.accept_store_invitation($1) AS result`, [
      invitation[0].id,
    ]);
    assert.equal(result[0].result.store_id, STORE_A);
    assert.equal(result[0].result.role, 'staff');
  });

  const memberships = await rows(
    `SELECT store_id, role FROM public.store_members
      WHERE user_id = $1
      ORDER BY store_id`,
    [CROSS_MEMBER]
  );
  assert.deepEqual(
    memberships.map((row) => ({ ...row })),
    [
      { store_id: STORE_A, role: 'staff' },
      { store_id: STORE_B, role: 'cashier' },
    ]
  );
});

test('REVOKE: owners revoke invitations; employees and other tenants cannot', async () => {
  const invitation = await asUser(OWNER_A, async () =>
    rows(
      `SELECT * FROM public.invite_store_member_by_email($1, $2, $3)`,
      [STORE_A, 'revokee@example.com', 'cashier']
    )
  );

  await asUser(MANAGER_A, async () => {
    await expectDenied(
      rows(`SELECT public.revoke_store_invitation($1)`, [invitation[0].id]),
      /only the store owner/i
    );
  });

  await asUser(OWNER_B, async () => {
    await expectDenied(
      rows(`SELECT public.revoke_store_invitation($1)`, [invitation[0].id]),
      /only the store owner/i
    );
  });

  const revoked = await asUser(OWNER_A, async () =>
    rows(`SELECT public.revoke_store_invitation($1) AS result`, [
      invitation[0].id,
    ])
  );
  assert.equal(revoked.length, 1);

  const status = await rows(
    `SELECT status FROM public.store_invitations WHERE id = $1`,
    [invitation[0].id]
  );
  assert.equal(status[0].status, 'revoked');

  await asUser(REVOKEE, async () => {
    await expectDenied(
      rows(`SELECT public.accept_store_invitation($1)`, [invitation[0].id]),
      /not found or expired/i
    );
  });
});

// ── Membership authorization ──────────────────────────────────────────────

test('MEMBERSHIP: employees cannot remove their own membership or another employee', async () => {
  await asUser(MANAGER_A, async () => {
    const self = await rows(
      `DELETE FROM public.store_members
        WHERE store_id = $1 AND user_id = $2
        RETURNING id`,
      [STORE_A, MANAGER_A]
    );
    assert.equal(self.length, 0, 'RLS must hide the manager row from DELETE');

    const other = await rows(
      `DELETE FROM public.store_members
        WHERE store_id = $1 AND user_id = $2
        RETURNING id`,
      [STORE_A, STAFF_A]
    );
    assert.equal(other.length, 0);
  });

  await asUser(STAFF_A, async () => {
    const self = await rows(
      `DELETE FROM public.store_members
        WHERE store_id = $1 AND user_id = $2
        RETURNING id`,
      [STORE_A, STAFF_A]
    );
    assert.equal(self.length, 0, 'employees must no longer remove themselves');
  });
});

test('MEMBERSHIP: owner can update roles and remove non-owner members', async () => {
  await asUser(OWNER_A, async () => {
    const updated = await rows(
      `UPDATE public.store_members
          SET role = 'cashier'
        WHERE store_id = $1 AND user_id = $2
        RETURNING role`,
      [STORE_A, MANAGER_A]
    );
    assert.equal(updated[0].role, 'cashier');

    const removed = await rows(
      `DELETE FROM public.store_members
        WHERE store_id = $1 AND user_id = $2
        RETURNING id`,
      [STORE_A, STAFF_A]
    );
    assert.equal(removed.length, 1);
  });
});

test('MEMBERSHIP: the primary owner membership is immutable and undeletable', async () => {
  await asUser(OWNER_A, async () => {
    await expectDenied(
      rows(
        `UPDATE public.store_members SET role = 'manager'
          WHERE store_id = $1 AND user_id = $2`,
        [STORE_A, OWNER_A]
      ),
      /primary store owner membership cannot be changed/i
    );

    await expectDenied(
      rows(
        `UPDATE public.store_members SET status = 'invited'
          WHERE store_id = $1 AND user_id = $2`,
        [STORE_A, OWNER_A]
      ),
      /primary store owner membership cannot be changed/i
    );

    await expectDenied(
      rows(
        `DELETE FROM public.store_members
          WHERE store_id = $1 AND user_id = $2`,
        [STORE_A, OWNER_A]
      ),
      /primary store owner cannot be removed/i
    );
  });
});

test('MEMBERSHIP: store_id and user_id are immutable at the database layer', async () => {
  await asUser(OWNER_A, async () => {
    await expectDenied(
      rows(
        `UPDATE public.store_members SET store_id = $1
          WHERE store_id = $2 AND user_id = $3`,
        [STORE_B, STORE_A, MANAGER_A]
      ),
      /store_id and user_id are immutable/i
    );

    await expectDenied(
      rows(
        `UPDATE public.store_members SET user_id = $1
          WHERE store_id = $2 AND user_id = $3`,
        [INVITEE, STORE_A, MANAGER_A]
      ),
      /store_id and user_id are immutable/i
    );
  });
});

test('MEMBERSHIP: cross-tenant updates and deletes affect zero rows', async () => {
  await asUser(OWNER_B, async () => {
    const updated = await rows(
      `UPDATE public.store_members SET role = 'owner'
        WHERE store_id = $1 AND user_id = $2
        RETURNING id`,
      [STORE_A, MANAGER_A]
    );
    assert.equal(updated.length, 0);

    const deleted = await rows(
      `DELETE FROM public.store_members
        WHERE store_id = $1 AND user_id = $2
        RETURNING id`,
      [STORE_A, MANAGER_A]
    );
    assert.equal(deleted.length, 0);
  });
});

test('MEMBERSHIP: employees cannot self-promote or insert members directly', async () => {
  await asUser(MANAGER_A, async () => {
    const promoted = await rows(
      `UPDATE public.store_members SET role = 'owner'
        WHERE store_id = $1 AND user_id = $2
        RETURNING id`,
      [STORE_A, MANAGER_A]
    );
    assert.equal(promoted.length, 0);

    await expectDenied(
      rows(
        `INSERT INTO public.store_members (store_id, user_id, role, email)
         VALUES ($1, $2, 'cashier', 'x@example.com')`,
        [STORE_A, REVOKEE]
      ),
      /row-level security/i
    );
  });
});

test('MEMBERSHIP: invitation table writes require the owner RPCs', async () => {
  await asUser(OWNER_A, async () => {
    await expectDenied(
      rows(
        `INSERT INTO public.store_invitations (store_id, email, role, invited_by)
         VALUES ($1, 'direct@example.com', 'staff', $2)`,
        [STORE_A, OWNER_A]
      ),
      /permission denied/i
    );

    await expectDenied(
      rows(`UPDATE public.store_invitations SET role = 'owner'`),
      /permission denied/i
    );

    await expectDenied(
      rows(`DELETE FROM public.store_invitations`),
      /permission denied/i
    );
  });
});

test('SERVICE ROLE: trusted server role retains cross-tenant access', async () => {
  const result = await asServiceRole(async () =>
    rows(`SELECT store_id FROM public.store_invitations ORDER BY store_id`)
  );
  assert.ok(result.length >= 1);
  assert.ok(result.some((row) => row.store_id === STORE_A));
});

test('MIGRATION: the staged migration remains re-runnable after data exists', async () => {
  const beforeCounts = await rows(`
    SELECT
      (SELECT count(*)::int FROM public.store_members) AS members,
      (SELECT count(*)::int FROM public.store_invitations) AS invitations
  `);

  await resetToAdmin();
  await db.exec(memberSql);

  const afterCounts = await rows(`
    SELECT
      (SELECT count(*)::int FROM public.store_members) AS members,
      (SELECT count(*)::int FROM public.store_invitations) AS invitations
  `);

  assert.deepEqual(afterCounts, beforeCounts);
});
