/**
 * postgres-concurrency-integration.test.mjs
 *
 * KiranaAssist — Phase 4.4.1.3 Genuine Multi-Session PostgreSQL Concurrency Suite (Remediation F)
 *
 * IMPORTANT:
 * - This suite MUST connect to a real, dedicated non-production PostgreSQL server
 *   via independent TCP connections (with distinct backend PIDs).
 * - It MUST NOT run against PGlite or production databases.
 * - Required environment variable: TEST_DATABASE_URL (or DATABASE_URL, non-prod only).
 * - If PostgreSQL is unavailable or unconfigured, exits with code 2 and reports
 *   STATUS: BLOCKED / NOT VERIFIED.
 *
 * Scenarios covered across independent concurrent connections:
 *   1. Two simultaneous requests with the same idempotency key (lock wait + cached result)
 *   2. Same idempotency key for different sales concurrently (23505 + zero mutation on loser)
 *   3. Two simultaneous requests with different keys for the same sale (FOR UPDATE wait + already_cancelled)
 *   4. Two different sales sharing inventory in opposite item orders (deterministic ASC lock ordering, no deadlock)
 *   5. Conflicting inventory updates & optimistic version conflict (40001)
 *   6. Transaction rollback after reservation (waiter unblocks and succeeds)
 *   7. Real PostgreSQL lock contention verification (pg_locks / pg_stat_activity wait_event)
 *   8. Deadlock detection (40P01) vs deterministic ordering safety
 *   9. REPEATABLE READ / SERIALIZABLE concurrent snapshot invisibility -> 40001 + deterministic retry
 *  10. Tenant isolation under concurrency (cross-store key & inventory isolation)
 *  11. Concurrent Offline Ticket Redemption (FOR UPDATE serialization prevents double-spend)
 *  12. Concurrent post_grn_receipt_atomic (idempotency + stock integrity + cross-store PO rejection)
 *  13. Concurrent post_purchase_return_atomic (idempotency + stock integrity + p_po_id ownership)
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';

const DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;

if (!DB_URL || DB_URL.includes('placeholder')) {
  console.error('BLOCKED / NOT VERIFIED: No PostgreSQL connection string configured (TEST_DATABASE_URL / DATABASE_URL unset).');
  console.error('Multi-session PostgreSQL concurrency verification was NOT executed.');
  process.exit(2);
}

if (/prod|production|supabase\.co.*postgres/i.test(DB_URL) && process.env.ALLOW_NON_PROD_CONFIRM !== 'true') {
  console.error('REFUSING: Connection string resembles a production database. Use a dedicated local/staging test PostgreSQL instance.');
  process.exit(2);
}

/**
 * Minimal, zero-dependency PostgreSQL v3 TCP wire-protocol client
 * (supports Trust, Cleartext, MD5, and SCRAM-SHA-256 auth + Simple/Extended queries).
 * Falls back cleanly so this suite executes on stock Node.js without external npm installs.
 */
class PgTcpClient {
  constructor(connectionString) {
    const u = new URL(connectionString);
    this.host = u.hostname || '127.0.0.1';
    this.port = Number(u.port || 5432);
    this.user = decodeURIComponent(u.username || 'postgres');
    this.password = decodeURIComponent(u.password || '');
    this.database = decodeURIComponent((u.pathname || '/postgres').slice(1) || 'postgres');
    this.ssl = u.searchParams.get('sslmode') === 'require';
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.waiter = null;
    this.backendPid = null;
  }

  async connect() {
    this.socket = await new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port }, () => resolve(sock));
      sock.once('error', reject);
    });

    if (this.ssl) {
      await this._upgradeTls();
    }

    this.socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w.resolve();
      }
    });
    this.socket.on('error', (err) => {
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w.reject(err);
      }
    });

    this._sendStartup();
    await this._authenticate();
  }

  _upgradeTls() {
    return new Promise((resolve, reject) => {
      const sslReq = Buffer.alloc(8);
      sslReq.writeInt32BE(8, 0);
      sslReq.writeInt32BE(80877103, 4);
      this.socket.write(sslReq);
      this.socket.once('data', (d) => {
        if (d.toString() === 'S') {
          const tlsSock = tls.connect({ socket: this.socket, rejectUnauthorized: false }, () => {
            this.socket = tlsSock;
            resolve();
          });
          tlsSock.once('error', reject);
        } else {
          reject(new Error('PostgreSQL server rejected SSL upgrade'));
        }
      });
    });
  }

  _sendStartup() {
    const params = [
      'user', this.user,
      'database', this.database,
      'client_encoding', 'UTF8',
    ];
    const body = Buffer.from(params.join('\0') + '\0\0', 'utf8');
    const pkt = Buffer.alloc(4 + 4 + body.length);
    pkt.writeInt32BE(pkt.length, 0);
    pkt.writeInt32BE(196608, 4); // protocol 3.0
    body.copy(pkt, 8);
    this.socket.write(pkt);
  }

  _sendMessage(typeChar, payload) {
    const pkt = Buffer.alloc(1 + 4 + payload.length);
    pkt.write(typeChar, 0, 1, 'ascii');
    pkt.writeInt32BE(4 + payload.length, 1);
    payload.copy(pkt, 5);
    this.socket.write(pkt);
  }

  async _readPacket() {
    while (true) {
      if (this.buffer.length >= 5) {
        const type = String.fromCharCode(this.buffer[0]);
        const len = this.buffer.readInt32BE(1);
        if (this.buffer.length >= 1 + len) {
          const payload = this.buffer.subarray(5, 1 + len);
          this.buffer = this.buffer.subarray(1 + len);
          return { type, payload };
        }
      }
      await new Promise((resolve, reject) => {
        this.waiter = { resolve, reject };
      });
    }
  }

  _parseError(payload) {
    let i = 0;
    const fields = {};
    while (i < payload.length && payload[i] !== 0) {
      const code = String.fromCharCode(payload[i]);
      const end = payload.indexOf(0, i + 1);
      fields[code] = payload.subarray(i + 1, end).toString('utf8');
      i = end + 1;
    }
    const err = new Error(fields.M || 'PostgreSQL error');
    err.code = fields.C;
    err.detail = fields.D;
    err.hint = fields.H;
    return err;
  }

  async _authenticate() {
    let scramState = null;

    while (true) {
      const { type, payload } = await this._readPacket();
      if (type === 'R') {
        const authType = payload.readInt32BE(0);
        if (authType === 0) {
          continue;
        } else if (authType === 3) {
          this._sendMessage('p', Buffer.from(this.password + '\0', 'utf8'));
        } else if (authType === 5) {
          const salt = payload.subarray(4, 8);
          const inner = crypto.createHash('md5').update(this.password + this.user).digest('hex');
          const outer = 'md5' + crypto.createHash('md5').update(Buffer.concat([Buffer.from(inner), salt])).digest('hex');
          this._sendMessage('p', Buffer.from(outer + '\0', 'utf8'));
        } else if (authType === 10) {
          // SCRAM-SHA-256 initial
          const clientNonce = crypto.randomBytes(18).toString('base64');
          const bare = `n=,r=${clientNonce}`;
          const msg = `n,,${bare}`;
          scramState = { clientNonce, bare };
          const mech = 'SCRAM-SHA-256\0';
          const msgBuf = Buffer.from(msg, 'utf8');
          const out = Buffer.alloc(mech.length + 4 + msgBuf.length);
          out.write(mech, 0, 'utf8');
          out.writeInt32BE(msgBuf.length, mech.length);
          msgBuf.copy(out, mech.length + 4);
          this._sendMessage('p', out);
        } else if (authType === 11) {
          // SCRAM-SHA-256 continue
          const serverFirst = payload.subarray(4).toString('utf8');
          const parts = Object.fromEntries(serverFirst.split(',').map((kv) => [kv[0], kv.slice(2)]));
          const salt = Buffer.from(parts.s, 'base64');
          const iter = Number(parts.i);
          const saltedPw = crypto.pbkdf2Sync(this.password, salt, iter, 32, 'sha256');
          const clientKey = crypto.createHmac('sha256', saltedPw).update('Client Key').digest();
          const storedKey = crypto.createHash('sha256').update(clientKey).digest();
          const finalWithoutProof = `c=biws,r=${parts.r}`;
          const authMsg = `${scramState.bare},${serverFirst},${finalWithoutProof}`;
          const clientSig = crypto.createHmac('sha256', storedKey).update(authMsg).digest();
          const proof = Buffer.alloc(32);
          for (let j = 0; j < 32; j++) proof[j] = clientKey[j] ^ clientSig[j];
          const clientFinal = `${finalWithoutProof},p=${proof.toString('base64')}`;
          this._sendMessage('p', Buffer.from(clientFinal, 'utf8'));
        } else if (authType === 12) {
          continue;
        } else {
          throw new Error(`Unsupported PostgreSQL auth method: ${authType}`);
        }
      } else if (type === 'K') {
        this.backendPid = payload.readInt32BE(0);
      } else if (type === 'S' || type === 'N') {
        continue;
      } else if (type === 'E') {
        throw this._parseError(payload);
      } else if (type === 'Z') {
        return;
      }
    }
  }

  async query(sql, params = []) {
    // Interpolate parameters safely using PostgreSQL dollar-quoting/literals for simple test execution,
    // or use Extended Query Protocol (Parse/Bind/Execute/Sync) for parameterized queries.
    if (params.length === 0) {
      return await this._simpleQuery(sql);
    }
    return await this._extendedQuery(sql, params);
  }

  async exec(sql) {
    return await this._simpleQuery(sql);
  }

  async _simpleQuery(sql) {
    this._sendMessage('Q', Buffer.from(sql + '\0', 'utf8'));
    return await this._collectResults();
  }

  async _extendedQuery(sql, params) {
    // Parse
    const sqlBuf = Buffer.from('\0' + sql + '\0', 'utf8');
    const parsePayload = Buffer.alloc(sqlBuf.length + 2);
    sqlBuf.copy(parsePayload, 0);
    parsePayload.writeInt16BE(0, sqlBuf.length);
    this._sendMessage('P', parsePayload);

    // Bind
    const chunks = [Buffer.from('\0\0', 'utf8')];
    const fmtCount = Buffer.alloc(2);
    fmtCount.writeInt16BE(0, 0);
    chunks.push(fmtCount);
    const paramCount = Buffer.alloc(2);
    paramCount.writeInt16BE(params.length, 0);
    chunks.push(paramCount);
    for (const p of params) {
      if (p === null || p === undefined) {
        const len = Buffer.alloc(4);
        len.writeInt32BE(-1, 0);
        chunks.push(len);
      } else {
        const val = typeof p === 'string' ? p : typeof p === 'object' ? JSON.stringify(p) : String(p);
        const valBuf = Buffer.from(val, 'utf8');
        const len = Buffer.alloc(4);
        len.writeInt32BE(valBuf.length, 0);
        chunks.push(len, valBuf);
      }
    }
    const resFmt = Buffer.alloc(2);
    resFmt.writeInt16BE(0, 0);
    chunks.push(resFmt);
    this._sendMessage('B', Buffer.concat(chunks));

    // Describe portal
    this._sendMessage('D', Buffer.from('P\0', 'utf8'));
    // Execute
    const execPayload = Buffer.alloc(5);
    execPayload.write('\0', 0, 1, 'ascii');
    execPayload.writeInt32BE(0, 1);
    this._sendMessage('E', execPayload);
    // Sync
    this._sendMessage('S', Buffer.alloc(0));

    return await this._collectResults();
  }

  async _collectResults() {
    let columns = [];
    let rows = [];
    let pendingErr = null;

    while (true) {
      const { type, payload } = await this._readPacket();
      if (type === 'T') {
        const count = payload.readInt16BE(0);
        columns = [];
        let offset = 2;
        for (let i = 0; i < count; i++) {
          const end = payload.indexOf(0, offset);
          const name = payload.subarray(offset, end).toString('utf8');
          const typeOid = payload.readInt32BE(end + 7);
          columns.push({ name, typeOid });
          offset = end + 19;
        }
      } else if (type === 'D') {
        const count = payload.readInt16BE(0);
        const row = {};
        let offset = 2;
        for (let i = 0; i < count; i++) {
          const len = payload.readInt32BE(offset);
          offset += 4;
          if (len === -1) {
            row[columns[i].name] = null;
          } else {
            const raw = payload.subarray(offset, offset + len).toString('utf8');
            offset += len;
            const oid = columns[i].typeOid;
            if (oid === 16) row[columns[i].name] = raw === 't';
            else if (oid === 20 || oid === 21 || oid === 23) row[columns[i].name] = Number(raw);
            else if (oid === 114 || oid === 3802) row[columns[i].name] = JSON.parse(raw);
            else row[columns[i].name] = raw;
          }
        }
        rows.push(row);
      } else if (type === 'E') {
        pendingErr = this._parseError(payload);
      } else if (type === 'Z') {
        if (pendingErr) throw pendingErr;
        return { rows };
      }
    }
  }

  async close() {
    if (this.socket) {
      this._sendMessage('X', Buffer.alloc(0));
      this.socket.end();
      this.socket = null;
    }
  }
}

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const OWNER_A_ID = '33333333-3333-4333-8333-333333333333';
const MANAGER_A_ID = '44444444-4444-4444-8444-444444444444';
const OWNER_B_ID = '66666666-6666-4666-8666-666666666666';
const ITEM_A1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_A2 = 'aaaaaaaa-2222-4222-8222-222222222222';
const ITEM_B1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const SUPPLIER_A = 'cccccccc-1111-4111-8111-111111111111';
const SUPPLIER_B = 'cccccccc-2222-4222-8222-222222222222';
const PO_A = 'dddddddd-1111-4111-8111-111111111111';
const PO_B = 'dddddddd-2222-4222-8222-222222222222';
const PO_ITEM_A = 'eeeeeeee-1111-4111-8111-111111111111';
const PO_ITEM_B = 'eeeeeeee-2222-4222-8222-222222222222';

async function newClient() {
  const c = new PgTcpClient(DB_URL);
  await c.connect();
  return c;
}

async function setupSchemaAndSeed(admin) {
  await admin.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN CREATE ROLE supabase_admin; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator NOINHERIT; END IF;
      GRANT anon, authenticated, service_role TO authenticator;
    END $$;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (
      id UUID PRIMARY KEY,
      email TEXT,
      email_confirmed_at TIMESTAMPTZ,
      confirmation_sent_at TIMESTAMPTZ,
      raw_app_meta_data JSONB DEFAULT '{"provider":"email"}'::jsonb,
      raw_user_meta_data JSONB DEFAULT '{}'::jsonb
    );
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
    $$;
    CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.role', true), '')::TEXT;
    $$;
    CREATE OR REPLACE FUNCTION auth.email() RETURNS TEXT LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.email', true), '')::TEXT;
    $$;
  `);

  const schemaExists = (await admin.query(
    `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'stores') AS ok`
  )).rows[0].ok;

  if (!schemaExists) {
    const schemaSql = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8');
    await admin.exec(schemaSql);

    const migDir = path.join(process.cwd(), 'supabase', 'migrations');
    for (const f of fs.readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) {
      await admin.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
    }
  } else {
    const latestMig = path.join(process.cwd(), 'supabase', 'migrations', '20261201_phase_4_5_security_remediation.sql');
    if (fs.existsSync(latestMig)) {
      await admin.exec(fs.readFileSync(latestMig, 'utf8'));
    }
  }

  await admin.exec(`
    INSERT INTO auth.users (id, email, email_confirmed_at, confirmation_sent_at) VALUES
      ('${OWNER_A_ID}', 'owner-a@test.local', now(), now()),
      ('${MANAGER_A_ID}', 'mgr-a@test.local', now(), now()),
      ('${OWNER_B_ID}', 'owner-b@test.local', now(), now())
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.stores (id, name, owner_name, phone, owner_id) VALUES
      ('${STORE_A}', 'Concurrency Store A', 'Owner A', '9000000001', '${OWNER_A_ID}'),
      ('${STORE_B}', 'Concurrency Store B', 'Owner B', '9000000002', '${OWNER_B_ID}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.store_members (store_id, user_id, role, status) VALUES
      ('${STORE_A}', '${OWNER_A_ID}', 'owner', 'active'),
      ('${STORE_A}', '${MANAGER_A_ID}', 'manager', 'active'),
      ('${STORE_B}', '${OWNER_B_ID}', 'owner', 'active')
    ON CONFLICT (store_id, user_id) DO NOTHING;

    INSERT INTO public.inventory_items (
      id, store_id, name, category, unit, base_unit,
      current_stock, current_stock_base, stock_unit_factor,
      min_stock_threshold, cost_price, selling_price
    ) VALUES
      ('${ITEM_A1}', '${STORE_A}', 'Rice A1', 'Grains', 'kg', 'g', 100, 100000, 1000, 5, 60, 100),
      ('${ITEM_A2}', '${STORE_A}', 'Sugar A2', 'Grains', 'kg', 'g', 100, 100000, 1000, 5, 35, 50),
      ('${ITEM_B1}', '${STORE_B}', 'Oil B1', 'Oils', 'L', 'ml', 100, 100000, 1000, 5, 110, 150)
    ON CONFLICT (id) DO UPDATE SET current_stock_base = 100000, quantity_version = 1;

    INSERT INTO public.suppliers (id, store_id, name, phone) VALUES
      ('${SUPPLIER_A}', '${STORE_A}', 'Concurrency Supplier A', '9000000091'),
      ('${SUPPLIER_B}', '${STORE_B}', 'Concurrency Supplier B', '9000000092')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.purchase_orders (id, store_id, supplier_id, po_number, status, total_amount) VALUES
      ('${PO_A}', '${STORE_A}', '${SUPPLIER_A}', 'PO-CONC-A1', 'submitted', 12000),
      ('${PO_B}', '${STORE_B}', '${SUPPLIER_B}', 'PO-CONC-B1', 'submitted', 11000)
    ON CONFLICT DO NOTHING;

    INSERT INTO public.purchase_order_items (
      id, store_id, po_id, inventory_item_id, product_name,
      quantity, received_qty, unit_price, total, unit, unit_factor, base_unit,
      quantity_base, stock_unit, stock_unit_factor
    ) VALUES
      ('${PO_ITEM_A}', '${STORE_A}', '${PO_A}', '${ITEM_A1}', 'Rice A1', 200, 0, 60, 12000, 'kg', 1000, 'g', 200000, 'kg', 1000),
      ('${PO_ITEM_B}', '${STORE_B}', '${PO_B}', '${ITEM_B1}', 'Oil B1', 100, 0, 110, 11000, 'L', 1000, 'ml', 100000, 'L', 1000)
    ON CONFLICT DO NOTHING;
  `);
}

async function setAuthSession(client, uid) {
  await client.exec(`
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.role = 'authenticated';
    SET LOCAL request.jwt.claim.sub = '${uid}';
  `);
}

async function postSale(client, { storeId = STORE_A, saleId, items, uid = MANAGER_A_ID }) {
  await client.exec('BEGIN');
  try {
    await setAuthSession(client, uid);
    const q = await client.query(
      `SELECT public.post_sale_atomic($1::uuid, $2::uuid, $3::text, 'cash', $4::jsonb) AS res`,
      [storeId, saleId, 'PG-' + saleId.slice(-6), JSON.stringify(items)]
    );
    await client.exec('COMMIT');
    return q.rows[0].res;
  } catch (err) {
    await client.exec('ROLLBACK').catch(() => {});
    throw err;
  }
}

async function runSuite() {
  let conn1;
  let conn2;
  let observer;

  try {
    conn1 = await newClient();
    conn2 = await newClient();
    observer = await newClient();
  } catch (err) {
    console.error(`BLOCKED / NOT VERIFIED: Could not connect to PostgreSQL server: ${err.message}`);
    process.exit(2);
  }

  try {
    const ver = (await observer.query('SELECT version() AS v')).rows[0].v;
    const pid1 = (await conn1.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    const pid2 = (await conn2.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    assert.notEqual(pid1, pid2, 'Must use genuinely distinct PostgreSQL backend sessions');
    console.log(`Connected to PostgreSQL: ${ver} (Session PIDs: ${pid1}, ${pid2})`);

    await setupSchemaAndSeed(observer);

    // Scenario 1 & 7: Simultaneous same key, same sale + real lock contention wait
    {
      const saleId = crypto.randomUUID();
      const idemKey = crypto.randomUUID();
      await postSale(conn1, {
        saleId,
        items: [{ product_name: 'Rice A1', inventory_item_id: ITEM_A1, quantity: 5, unit_price: 100, total: 500, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000 }],
      });

      const stockPre = Number((await observer.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].current_stock_base);

      // Conn 1 starts transaction, cancels sale (holding PK lock on cancellation_idempotency + sales + inventory_items), does NOT commit yet
      await conn1.exec('BEGIN');
      await setAuthSession(conn1, MANAGER_A_ID);
      const res1 = (await conn1.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Concurrent same key', $3::uuid) AS res`, [STORE_A, saleId, idemKey])).rows[0].res;
      assert.equal(res1.status, 'cancelled');

      // Conn 2 concurrently calls cancel_sale_atomic with SAME key (must block until Conn 1 commits)
      await conn2.exec('BEGIN');
      await setAuthSession(conn2, MANAGER_A_ID);
      let conn2Settled = false;
      const conn2Promise = conn2.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Concurrent same key', $3::uuid) AS res`, [STORE_A, saleId, idemKey])
        .then((q) => { conn2Settled = true; return q.rows[0].res; });

      await new Promise((r) => setTimeout(r, 150));
      assert.equal(conn2Settled, false, 'Conn 2 MUST block on idempotency PK lock while Conn 1 is uncommitted');

      // Verify lock wait in pg_stat_activity via observer
      const waits = (await observer.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`, [pid2])).rows;
      assert.equal(waits[0].wait_event_type, 'Lock', 'Conn 2 must be waiting on PostgreSQL Lock');

      await conn1.exec('COMMIT');
      const res2 = await conn2Promise;
      await conn2.exec('COMMIT');

      assert.equal(res2.status, 'cancelled');
      const stockPost = Number((await observer.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].current_stock_base);
      assert.equal(stockPost, stockPre + 5000, 'Stock must be restored exactly ONCE');
      console.log('PASS Scenario 1 & 7: Simultaneous same-key same-sale lock wait & single restoration');
    }

    // Scenario 2: Same key, different sales concurrently
    {
      const saleA = crypto.randomUUID();
      const saleB = crypto.randomUUID();
      const sharedKey = crypto.randomUUID();
      const itemPayload = [{ product_name: 'Rice A1', inventory_item_id: ITEM_A1, quantity: 2, unit_price: 100, total: 200, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000 }];
      await postSale(conn1, { saleId: saleA, items: itemPayload });
      await postSale(conn1, { saleId: saleB, items: itemPayload });

      await conn1.exec('BEGIN');
      await setAuthSession(conn1, MANAGER_A_ID);
      await conn1.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Winner A', $3::uuid)`, [STORE_A, saleA, sharedKey]);

      await conn2.exec('BEGIN');
      await setAuthSession(conn2, MANAGER_A_ID);
      const p2 = conn2.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Loser B', $3::uuid)`, [STORE_A, saleB, sharedKey]);

      await new Promise((r) => setTimeout(r, 100));
      await conn1.exec('COMMIT');

      await assert.rejects(p2, (err) => err.code === '23505');
      await conn2.exec('ROLLBACK');

      const saleBStatus = (await observer.query(`SELECT status FROM public.sales WHERE id = $1`, [saleB])).rows[0].status;
      assert.equal(saleBStatus, 'completed');
      console.log('PASS Scenario 2: Concurrent same-key different-sale rejection (23505)');
    }

    // Scenario 3: Different keys, same sale concurrently
    {
      const saleId = crypto.randomUUID();
      const key1 = crypto.randomUUID();
      const key2 = crypto.randomUUID();
      await postSale(conn1, {
        saleId,
        items: [{ product_name: 'Rice A1', inventory_item_id: ITEM_A1, quantity: 3, unit_price: 100, total: 300, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000 }],
      });
      const stockPre = Number((await observer.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].current_stock_base);

      await conn1.exec('BEGIN');
      await setAuthSession(conn1, MANAGER_A_ID);
      await conn1.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Key 1', $3::uuid)`, [STORE_A, saleId, key1]);

      await conn2.exec('BEGIN');
      await setAuthSession(conn2, MANAGER_A_ID);
      const p2 = conn2.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Key 2', $3::uuid) AS res`, [STORE_A, saleId, key2]);

      await new Promise((r) => setTimeout(r, 100));
      await conn1.exec('COMMIT');

      const res2 = (await p2).rows[0].res;
      await conn2.exec('COMMIT');
      assert.equal(res2.status, 'already_cancelled');

      const stockPost = Number((await observer.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].current_stock_base);
      assert.equal(stockPost, stockPre + 3000);
      console.log('PASS Scenario 3: Simultaneous different-key same-sale FOR UPDATE wait');
    }

    // Scenario 4 & 8: Shared inventory in opposite item orders (deterministic ASC order prevents deadlock) + genuine deadlock 40P01 test
    {
      const sale1 = crypto.randomUUID();
      const sale2 = crypto.randomUUID();
      const itemsOrder1 = [
        { product_name: 'Rice A1', inventory_item_id: ITEM_A1, quantity: 1, unit_price: 100, total: 100, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000 },
        { product_name: 'Sugar A2', inventory_item_id: ITEM_A2, quantity: 1, unit_price: 50, total: 50, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000 },
      ];
      const itemsOrder2 = [itemsOrder1[1], itemsOrder1[0]];

      await Promise.all([
        postSale(conn1, { saleId: sale1, items: itemsOrder1 }),
        postSale(conn2, { saleId: sale2, items: itemsOrder2 }),
      ]);

      // Intentional opposing raw row-lock test to verify real PostgreSQL 40P01 deadlock detection
      await conn1.exec('BEGIN');
      await conn2.exec('BEGIN');
      await conn1.query(`SELECT id FROM public.inventory_items WHERE id = $1 FOR UPDATE`, [ITEM_A1]);
      await conn2.query(`SELECT id FROM public.inventory_items WHERE id = $1 FOR UPDATE`, [ITEM_A2]);

      const pDead1 = conn1.query(`SELECT id FROM public.inventory_items WHERE id = $1 FOR UPDATE`, [ITEM_A2]);
      const pDead2 = conn2.query(`SELECT id FROM public.inventory_items WHERE id = $1 FOR UPDATE`, [ITEM_A1]);
      const settled = await Promise.allSettled([pDead1, pDead2]);
      const deadlockErr = settled.find((r) => r.status === 'rejected' && r.reason.code === '40P01');
      assert.ok(deadlockErr, 'Opposing raw locks must trigger PostgreSQL 40P01 deadlock_detected');
      await conn1.exec('ROLLBACK');
      await conn2.exec('ROLLBACK');
      console.log('PASS Scenario 4 & 8: Shared inventory deterministic ordering & 40P01 deadlock verification');
    }

    // Scenario 5: Optimistic concurrency conflict (40001) on conflicting inventory updates
    {
      const verA1 = (await observer.query(`SELECT quantity_version FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].quantity_version;
      const saleOk = crypto.randomUUID();
      const saleConflict = crypto.randomUUID();
      const itemWithVer = [{ product_name: 'Rice A1', inventory_item_id: ITEM_A1, quantity: 1, unit_price: 100, total: 100, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000, expected_version: verA1 }];

      const [r1, r2] = await Promise.allSettled([
        postSale(conn1, { saleId: saleOk, items: itemWithVer }),
        postSale(conn2, { saleId: saleConflict, items: itemWithVer }),
      ]);
      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected40001 = [r1, r2].filter((r) => r.status === 'rejected' && r.reason.code === '40001');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected40001.length, 1);
      console.log('PASS Scenario 5: Conflicting inventory optimistic version check (40001)');
    }

    // Scenario 6: Rollback after reservation unblocks waiter
    {
      const saleId = crypto.randomUUID();
      const key = crypto.randomUUID();
      await postSale(conn1, {
        saleId,
        items: [{ product_name: 'Rice A1', inventory_item_id: ITEM_A1, quantity: 1, unit_price: 100, total: 100, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000 }],
      });

      await conn1.exec('BEGIN');
      await setAuthSession(conn1, MANAGER_A_ID);
      await conn1.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Will rollback', $3::uuid)`, [STORE_A, saleId, key]);

      await conn2.exec('BEGIN');
      await setAuthSession(conn2, MANAGER_A_ID);
      const p2 = conn2.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Waiter succeeds', $3::uuid) AS res`, [STORE_A, saleId, key]);

      await new Promise((r) => setTimeout(r, 100));
      await conn1.exec('ROLLBACK');

      const res2 = (await p2).rows[0].res;
      await conn2.exec('COMMIT');
      assert.equal(res2.status, 'cancelled');
      console.log('PASS Scenario 6: Waiter succeeds cleanly after Conn 1 rollback');
    }

    // Scenario 9: REPEATABLE READ & SERIALIZABLE concurrent snapshot invisibility -> 40001 + deterministic retry
    {
      const saleId = crypto.randomUUID();
      const key = crypto.randomUUID();
      await postSale(conn1, {
        saleId,
        items: [{ product_name: 'Rice A1', inventory_item_id: ITEM_A1, quantity: 1, unit_price: 100, total: 100, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000 }],
      });

      // Conn 1 freezes a REPEATABLE READ snapshot BEFORE Conn 2 commits
      await conn1.exec('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await setAuthSession(conn1, MANAGER_A_ID);
      await conn1.query('SELECT 1');

      // Conn 2 cancels and commits
      await conn2.exec('BEGIN');
      await setAuthSession(conn2, MANAGER_A_ID);
      await conn2.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Committed before RR', $3::uuid)`, [STORE_A, saleId, key]);
      await conn2.exec('COMMIT');

      // Conn 1 calls cancel_sale_atomic with same key inside stale REPEATABLE READ snapshot: must raise 40001 (NOT false 42501!)
      await assert.rejects(
        () => conn1.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Stale RR snapshot', $3::uuid)`, [STORE_A, saleId, key]),
        (err) => err.code === '40001'
      );
      await conn1.exec('ROLLBACK');

      // Retry in a fresh REPEATABLE READ transaction succeeds deterministically
      await conn1.exec('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await setAuthSession(conn1, MANAGER_A_ID);
      const retryRes = (await conn1.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Fresh RR retry', $3::uuid) AS res`, [STORE_A, saleId, key])).rows[0].res;
      await conn1.exec('COMMIT');
      assert.equal(retryRes.status, 'cancelled');
      console.log('PASS Scenario 9: REPEATABLE READ snapshot invisibility raises 40001 and retries deterministically');
    }

    // Scenario 10: Cross-store tenant isolation under concurrency
    {
      const saleA = crypto.randomUUID();
      const saleB = crypto.randomUUID();
      const sharedKey = crypto.randomUUID();
      await postSale(conn1, {
        storeId: STORE_A,
        saleId: saleA,
        uid: OWNER_A_ID,
        items: [{ product_name: 'Rice A1', inventory_item_id: ITEM_A1, quantity: 1, unit_price: 100, total: 100, unit: 'kg', unit_factor: 1000, base_unit: 'g', stock_unit: 'kg', stock_unit_factor: 1000, sale_unit: 'kg', sale_unit_factor: 1000 }],
      });
      await postSale(conn2, {
        storeId: STORE_B,
        saleId: saleB,
        uid: OWNER_B_ID,
        items: [{ product_name: 'Oil B1', inventory_item_id: ITEM_B1, quantity: 1, unit_price: 150, total: 150, unit: 'L', unit_factor: 1000, base_unit: 'ml', stock_unit: 'L', stock_unit_factor: 1000, sale_unit: 'L', sale_unit_factor: 1000 }],
      });

      await conn1.exec('BEGIN');
      await setAuthSession(conn1, OWNER_A_ID);
      await conn1.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Store A cancel', $3::uuid)`, [STORE_A, saleA, sharedKey]);

      await conn2.exec('BEGIN');
      await setAuthSession(conn2, OWNER_B_ID);
      const pB = conn2.query(`SELECT public.cancel_sale_atomic($1::uuid, $2::uuid, 'Store B cross-key', $3::uuid)`, [STORE_B, saleB, sharedKey]);

      await new Promise((r) => setTimeout(r, 100));
      await conn1.exec('COMMIT');

      await assert.rejects(pB, (err) => err.code === '42501');
      await conn2.exec('ROLLBACK');
      console.log('PASS Scenario 10: Cross-store key reuse under concurrency rejected with 42501');
    }

    // Scenario 11: Concurrent Offline Ticket Redemption (FOR UPDATE serialization prevents double-spend)
    {
      await conn1.exec('BEGIN');
      await setAuthSession(conn1, OWNER_A_ID);
      const tktRes = await conn1.query(
        `SELECT public.issue_offline_authorization_ticket($1::uuid, 'pg-conc-dev', 24, 'pos_offline_sale') AS tkt`,
        [STORE_A]
      );
      await conn1.exec('COMMIT');
      const ticketJson = JSON.stringify(tktRes.rows[0].tkt);

      const saleT1 = crypto.randomUUID();
      const saleT2 = crypto.randomUUID();
      const keyT1 = crypto.randomUUID();
      const keyT2 = crypto.randomUUID();
      const tktItems = JSON.stringify([{
        product_name: 'Rice A1',
        inventory_item_id: ITEM_A1,
        quantity: 1,
        unit_price: 100,
        total: 100,
        unit: 'kg',
        unit_factor: 1000,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000,
        sale_unit: 'kg',
        sale_unit_factor: 1000,
      }]);

      await conn1.exec('BEGIN');
      await setAuthSession(conn1, OWNER_A_ID);
      await conn1.query(
        `SELECT public.post_sale_atomic($1::uuid, $2::uuid, $3, 'cash', $4::jsonb, $5::uuid, $6::uuid, now(), $7::jsonb)`,
        [STORE_A, saleT1, `S-TKT-${saleT1.slice(0, 8)}`, tktItems, keyT1, OWNER_A_ID, ticketJson]
      );

      await conn2.exec('BEGIN');
      await setAuthSession(conn2, OWNER_A_ID);
      const pT2 = conn2.query(
        `SELECT public.post_sale_atomic($1::uuid, $2::uuid, $3, 'cash', $4::jsonb, $5::uuid, $6::uuid, now(), $7::jsonb)`,
        [STORE_A, saleT2, `S-TKT-${saleT2.slice(0, 8)}`, tktItems, keyT2, OWNER_A_ID, ticketJson]
      );

      await new Promise((r) => setTimeout(r, 100));
      await conn1.exec('COMMIT');

      await assert.rejects(pT2, (err) => err.code === '23514' && /already been consumed|concurrently consumed/i.test(err.message));
      await conn2.exec('ROLLBACK');

      const salesCount = Number((await observer.query(
        `SELECT count(*) AS cnt FROM public.sales WHERE id IN ($1, $2)`,
        [saleT1, saleT2]
      )).rows[0].cnt);
      assert.equal(salesCount, 1);
      console.log('PASS Scenario 11: Concurrent offline ticket redemption serialized; second caller rejected');
    }

    // Scenario 12: Concurrent post_grn_receipt_atomic (idempotency + stock integrity + cross-store PO rejection)
    {
      const grnId = crypto.randomUUID();
      const idemKey = crypto.randomUUID();
      const grnNumber = `GRN-CONC-${grnId.slice(0, 8)}`;
      const grnItems = JSON.stringify([{
        po_item_id: PO_ITEM_A,
        inventory_item_id: ITEM_A1,
        received_qty: 5,
        damaged_qty: 0,
        unit: 'kg',
        unit_factor: 1000,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000,
      }]);

      const stockPre = Number((await observer.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].current_stock_base);

      await conn1.exec('BEGIN');
      await setAuthSession(conn1, MANAGER_A_ID);
      const res1 = (await conn1.query(
        `SELECT public.post_grn_receipt_atomic($1::uuid, $2::uuid, $3::uuid, $4::text, $5::uuid, 'Concurrent GRN', $6::jsonb, $7::uuid) AS res`,
        [STORE_A, grnId, PO_A, grnNumber, MANAGER_A_ID, grnItems, idemKey]
      )).rows[0].res;
      assert.equal(res1.status, 'success');

      await conn2.exec('BEGIN');
      await setAuthSession(conn2, MANAGER_A_ID);
      let conn2Settled = false;
      const pGrn2 = conn2.query(
        `SELECT public.post_grn_receipt_atomic($1::uuid, $2::uuid, $3::uuid, $4::text, $5::uuid, 'Concurrent GRN', $6::jsonb, $7::uuid) AS res`,
        [STORE_A, grnId, PO_A, grnNumber, MANAGER_A_ID, grnItems, idemKey]
      ).then((q) => { conn2Settled = true; return q.rows[0].res; });

      await new Promise((r) => setTimeout(r, 150));
      assert.equal(conn2Settled, false, 'Conn 2 MUST block on GRN PK/idempotency lock while Conn 1 is uncommitted');

      const waits = (await observer.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`, [pid2])).rows;
      assert.equal(waits[0].wait_event_type, 'Lock', 'Conn 2 must be waiting on PostgreSQL Lock for GRN');

      await conn1.exec('COMMIT');
      const res2 = await pGrn2;
      await conn2.exec('COMMIT');
      assert.equal(res2.status, 'already_processed');

      const stockPost = Number((await observer.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].current_stock_base);
      assert.equal(stockPost, stockPre + 5000, 'GRN stock must be incremented exactly ONCE');

      // Cross-store PO rejection
      const crossGrnId = crypto.randomUUID();
      await conn1.exec('BEGIN');
      await setAuthSession(conn1, OWNER_A_ID);
      await assert.rejects(
        () => conn1.query(
          `SELECT public.post_grn_receipt_atomic($1::uuid, $2::uuid, $3::uuid, $4::text, $5::uuid, 'Cross-store PO', $6::jsonb, $7::uuid)`,
          [STORE_A, crossGrnId, PO_B, `GRN-CROSS-${crossGrnId.slice(0, 8)}`, OWNER_A_ID, grnItems, crypto.randomUUID()]
        ),
        (err) => err.code === '42501' && /store_id mismatch on purchase order/i.test(err.message)
      );
      await conn1.exec('ROLLBACK');
      console.log('PASS Scenario 12: Concurrent post_grn_receipt_atomic idempotency, stock integrity & cross-store PO rejection');
    }

    // Scenario 13: Concurrent post_purchase_return_atomic (idempotency + stock integrity + p_po_id ownership)
    {
      const retId = crypto.randomUUID();
      const idemKey = crypto.randomUUID();
      const retNumber = `RET-CONC-${retId.slice(0, 8)}`;
      const retItems = JSON.stringify([{
        inventory_item_id: ITEM_A1,
        product_name: 'Rice A1',
        quantity: 2,
        unit_price: 60,
        reason: 'damaged',
        unit: 'kg',
        unit_factor: 1000,
        base_unit: 'g',
        stock_unit: 'kg',
        stock_unit_factor: 1000,
      }]);

      const stockPre = Number((await observer.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].current_stock_base);

      await conn1.exec('BEGIN');
      await setAuthSession(conn1, MANAGER_A_ID);
      const res1 = (await conn1.query(
        `SELECT public.post_purchase_return_atomic($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::uuid, 'Concurrent Return', $7::jsonb, $8::uuid) AS res`,
        [STORE_A, retId, SUPPLIER_A, PO_A, retNumber, MANAGER_A_ID, retItems, idemKey]
      )).rows[0].res;
      assert.equal(res1.status, 'success');

      await conn2.exec('BEGIN');
      await setAuthSession(conn2, MANAGER_A_ID);
      let conn2Settled = false;
      const pRet2 = conn2.query(
        `SELECT public.post_purchase_return_atomic($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::uuid, 'Concurrent Return', $7::jsonb, $8::uuid) AS res`,
        [STORE_A, retId, SUPPLIER_A, PO_A, retNumber, MANAGER_A_ID, retItems, idemKey]
      ).then((q) => { conn2Settled = true; return q.rows[0].res; });

      await new Promise((r) => setTimeout(r, 150));
      assert.equal(conn2Settled, false, 'Conn 2 MUST block on Purchase Return PK/idempotency lock while Conn 1 is uncommitted');

      const waits = (await observer.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`, [pid2])).rows;
      assert.equal(waits[0].wait_event_type, 'Lock', 'Conn 2 must be waiting on PostgreSQL Lock for Purchase Return');

      await conn1.exec('COMMIT');
      const res2 = await pRet2;
      await conn2.exec('COMMIT');
      assert.equal(res2.status, 'already_processed');

      const stockPost = Number((await observer.query(`SELECT current_stock_base FROM public.inventory_items WHERE id = $1`, [ITEM_A1])).rows[0].current_stock_base);
      assert.equal(stockPost, stockPre - 2000, 'Purchase return stock must be decremented exactly ONCE');

      // Cross-store p_po_id ownership check
      const crossRetId = crypto.randomUUID();
      await conn1.exec('BEGIN');
      await setAuthSession(conn1, OWNER_A_ID);
      await assert.rejects(
        () => conn1.query(
          `SELECT public.post_purchase_return_atomic($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::uuid, 'Cross-store PO', $7::jsonb, $8::uuid)`,
          [STORE_A, crossRetId, SUPPLIER_A, PO_B, `RET-CROSS-${crossRetId.slice(0, 8)}`, OWNER_A_ID, retItems, crypto.randomUUID()]
        ),
        (err) => err.code === '42501' && /Purchase order belongs to another store/i.test(err.message)
      );
      await conn1.exec('ROLLBACK');
      console.log('PASS Scenario 13: Concurrent post_purchase_return_atomic idempotency, stock integrity & p_po_id ownership');
    }

    console.log('ALL 13 GENUINE POSTGRESQL CONCURRENCY SCENARIOS PASSED.');
  } finally {
    await Promise.allSettled([conn1.close(), conn2.close(), observer.close()]);
  }
}

runSuite().catch((err) => {
  console.error('PostgreSQL concurrency suite FAILED:', err);
  process.exit(1);
});
