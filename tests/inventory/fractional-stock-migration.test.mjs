/**
 * Verifies `20261119_fractional_stock.sql` against an embedded PostgreSQL
 * (PGlite) instance.
 *
 * This tests the SQL itself: type conversion, data preservation, fractional
 * writes, and idempotency. It does not attempt to reproduce the hosted
 * Supabase project (auth schema, RLS roles, production data).
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/fractional-stock-migration.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION_SQL = fs.readFileSync(
  path.join(
    process.cwd(),
    'supabase',
    'migrations',
    '20261119_fractional_stock.sql'
  ),
  'utf8'
);

const ITEM_A = '11111111-1111-4111-8111-111111111111';
const ITEM_B = '22222222-2222-4222-8222-222222222222';

async function columnMeta(db) {
  const res = await db.query(`
    SELECT data_type, numeric_precision, numeric_scale, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'inventory_items'
      AND column_name = 'current_stock'
  `);
  return res.rows[0];
}

async function stockOf(db, id) {
  const res = await db.query(
    `SELECT current_stock FROM public.inventory_items WHERE id = $1`,
    [id]
  );
  return Number(res.rows[0].current_stock);
}

test('migrates integer current_stock to NUMERIC(12,2) without losing data', async () => {
  const db = new PGlite();

  try {
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS public;
      CREATE TABLE public.inventory_items (
        id UUID PRIMARY KEY,
        current_stock INTEGER NOT NULL DEFAULT 0,
        min_stock_threshold INTEGER NOT NULL DEFAULT 5
      );
      INSERT INTO public.inventory_items (id, current_stock, min_stock_threshold)
      VALUES ('${ITEM_A}', 10, 5), ('${ITEM_B}', 7, 3);
    `);

    const before = await columnMeta(db);
    assert.equal(before.data_type, 'integer');

    await db.exec(MIGRATION_SQL);

    const after = await columnMeta(db);
    assert.equal(after.data_type, 'numeric');
    assert.equal(Number(after.numeric_precision), 12);
    assert.equal(Number(after.numeric_scale), 2);
    assert.equal(after.is_nullable, 'NO');
    assert.match(String(after.column_default), /0/);

    // Existing integer counts are preserved exactly.
    assert.equal(await stockOf(db, ITEM_A), 10);
    assert.equal(await stockOf(db, ITEM_B), 7);

    // Fractional stock now persists instead of being rounded.
    await db.query(
      `UPDATE public.inventory_items SET current_stock = current_stock + 1.5 WHERE id = $1`,
      [ITEM_A]
    );
    assert.equal(await stockOf(db, ITEM_A), 11.5);

    await db.query(
      `UPDATE public.inventory_items SET current_stock = current_stock + 2.5 WHERE id = $1`,
      [ITEM_A]
    );
    assert.equal(await stockOf(db, ITEM_A), 14);

    await db.query(
      `UPDATE public.inventory_items SET current_stock = current_stock - 0.5 WHERE id = $1`,
      [ITEM_A]
    );
    assert.equal(await stockOf(db, ITEM_A), 13.5);

    await db.query(
      `UPDATE public.inventory_items SET current_stock = 1.25 WHERE id = $1`,
      [ITEM_B]
    );
    assert.equal(await stockOf(db, ITEM_B), 1.25);

    // Re-running the migration is a no-op and preserves everything.
    await db.exec(MIGRATION_SQL);
    const afterSecondRun = await columnMeta(db);
    assert.equal(afterSecondRun.data_type, 'numeric');
    assert.equal(Number(afterSecondRun.numeric_scale), 2);
    assert.equal(await stockOf(db, ITEM_A), 13.5);
    assert.equal(await stockOf(db, ITEM_B), 1.25);
  } finally {
    await db.close();
  }
});

test('migration is safe on a fresh schema where the column is already numeric', async () => {
  const db = new PGlite();

  try {
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS public;
      CREATE TABLE public.inventory_items (
        id UUID PRIMARY KEY,
        current_stock NUMERIC(12, 2) NOT NULL DEFAULT 0
      );
      INSERT INTO public.inventory_items (id, current_stock)
      VALUES ('${ITEM_A}', 2.25);
    `);

    await db.exec(MIGRATION_SQL);
    await db.exec(MIGRATION_SQL);

    const meta = await columnMeta(db);
    assert.equal(meta.data_type, 'numeric');
    assert.equal(await stockOf(db, ITEM_A), 2.25);
  } finally {
    await db.close();
  }
});
