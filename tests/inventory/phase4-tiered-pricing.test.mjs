/**
 * Phase 4 Price Lists & Multi-Unit Tiered Pricing Test Suite
 *
 * Verifies all Phase 4 requirements:
 *   1. Tier boundary conditions (e.g. 4.999 kg regular, 5.000 kg tier price)
 *   2. Fractional sale quantities in quantity tiers (e.g. 5.5 kg in a >= 5 kg tier)
 *   3. Multiple sale units (e.g. 'kg' tier vs 'pack' tier)
 *   4. Promotional pricing within active date window
 *   5. Expired promotions (reverting to tier or regular price)
 *   6. Overlapping price tiers (deterministic resolution to highest min_qty / lowest price)
 *   7. Discount limits & role-based validation
 *   8. Enforcing cost price floor & manager override
 *   9. Manual price overrides and permission snapshots
 *  10. Historical sale snapshot immutability
 *  11. Existing product compatibility (default product without tiers works seamlessly)
 *  12. Atomic sale posting with post_sale_atomic
 *  13. Idempotency and offline replay protection
 *  14. English and Hindi translation parity
 *
 * Run with:
 *   node --experimental-strip-types --test tests/inventory/phase4-tiered-pricing.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

// Translation dictionaries for parity check
import { en } from '../../src/locales/en.ts';
import { hi } from '../../src/locales/hi.ts';
import { PricingEngine } from '../../src/lib/pricing-engine.ts';

const MIGRATION_PHASE1_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261119_unit_aware_foundation.sql'),
  'utf8'
);

const MIGRATION_PHASE2_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261119_procurement_grn_unit_aware.sql'),
  'utf8'
);

const MIGRATION_PHASE3_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261120_pos_smart_billing_unit_aware.sql'),
  'utf8'
);

const MIGRATION_PHASE4_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261120_tiered_pricing_engine.sql'),
  'utf8'
);

const STORE_A = '11111111-1111-4111-8111-111111111111';
const STORE_B = '22222222-2222-4222-8222-222222222222';
const MANAGER_USER_ID = '33333333-3333-4333-8333-333333333333';
const CASHIER_USER_ID = '44444444-4444-4444-8444-444444444444';

const ITEM_RICE_KG_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const ITEM_OIL_L_A = 'bbbbbbbb-1111-4111-8111-111111111111';
const ITEM_SOAP_PCS_A = 'dddddddd-1111-4111-8111-111111111111';

async function setupDatabase() {
  const db = new PGlite();

  // Create baseline schema matching production
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon;
      END IF;
    END $$;

    CREATE SCHEMA IF NOT EXISTS public;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS private;

    CREATE OR REPLACE FUNCTION private.is_store_owner(p_store_id UUID)
    RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT true; $$;

    CREATE OR REPLACE FUNCTION private.is_store_member(p_store_id UUID)
    RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT true; $$;

    CREATE OR REPLACE FUNCTION private.has_store_role(p_store_id UUID, p_roles TEXT[])
    RETURNS BOOLEAN LANGUAGE sql AS $$ SELECT true; $$;

    CREATE TABLE IF NOT EXISTS auth.users (
      id UUID PRIMARY KEY,
      email TEXT
    );

    CREATE TABLE public.stores (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE public.suppliers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      name TEXT NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT true,
      categories TEXT[] NOT NULL DEFAULT '{}'
    );

    CREATE TABLE public.inventory_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      current_stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
      min_stock_threshold INTEGER NOT NULL DEFAULT 5,
      unit TEXT NOT NULL DEFAULT 'pcs',
      cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      selling_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE public.purchase_orders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      po_number TEXT NOT NULL DEFAULT 'PO-1',
      status TEXT NOT NULL DEFAULT 'draft',
      total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE public.purchase_order_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      po_id UUID NOT NULL REFERENCES public.purchase_orders(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      product_name TEXT NOT NULL,
      quantity NUMERIC(12, 2) NOT NULL,
      unit TEXT NOT NULL DEFAULT 'pcs',
      unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      received_qty NUMERIC(12, 2) NOT NULL DEFAULT 0
    );

    CREATE TABLE public.goods_received_notes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      po_id UUID REFERENCES public.purchase_orders(id),
      grn_number TEXT NOT NULL DEFAULT 'GRN-1',
      status TEXT NOT NULL DEFAULT 'partial',
      received_by UUID,
      received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE public.grn_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      grn_id UUID NOT NULL REFERENCES public.goods_received_notes(id),
      po_item_id UUID REFERENCES public.purchase_order_items(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      received_qty NUMERIC(12, 2) NOT NULL DEFAULT 0,
      damaged_qty NUMERIC(12, 2) NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE TABLE public.purchase_invoices (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      po_id UUID REFERENCES public.purchase_orders(id)
    );

    CREATE TABLE public.purchase_payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      invoice_id UUID NOT NULL REFERENCES public.purchase_invoices(id),
      amount NUMERIC(10, 2) NOT NULL
    );

    CREATE TABLE public.purchase_returns (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      supplier_id UUID NOT NULL REFERENCES public.suppliers(id),
      po_id UUID REFERENCES public.purchase_orders(id),
      return_number TEXT NOT NULL DEFAULT 'RET-1',
      status TEXT NOT NULL DEFAULT 'pending',
      total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      notes TEXT,
      created_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE public.purchase_return_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      return_id UUID NOT NULL REFERENCES public.purchase_returns(id),
      inventory_item_id UUID REFERENCES public.inventory_items(id),
      product_name TEXT NOT NULL,
      quantity NUMERIC(12, 2) NOT NULL DEFAULT 0,
      unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
      reason TEXT
    );

    CREATE TABLE public.stock_movements (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id UUID NOT NULL REFERENCES public.stores(id),
      inventory_item_id UUID NOT NULL REFERENCES public.inventory_items(id),
      movement_type TEXT NOT NULL DEFAULT 'manual_adjustment',
      quantity NUMERIC(12, 2) NOT NULL,
      reference_type TEXT,
      reference_id UUID,
      notes TEXT,
      created_by UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- Seed stores and users
    INSERT INTO auth.users (id, email) VALUES
      ('${MANAGER_USER_ID}', 'manager@kirana.test'),
      ('${CASHIER_USER_ID}', 'cashier@kirana.test');

    INSERT INTO public.stores (id, name) VALUES
      ('${STORE_A}', 'Store A'),
      ('${STORE_B}', 'Store B');

    -- Seed items for Store A: Rice (selling: 80, cost: 60), Oil (selling: 160, cost: 130), Soap (selling: 30, cost: 22)
    INSERT INTO public.inventory_items (id, store_id, name, unit, current_stock, cost_price, selling_price) VALUES
      ('${ITEM_RICE_KG_A}', '${STORE_A}', 'Basmati Rice', 'kg', 50.00, 60.00, 80.00),
      ('${ITEM_OIL_L_A}', '${STORE_A}', 'Mustard Oil', 'L', 30.00, 130.00, 160.00),
      ('${ITEM_SOAP_PCS_A}', '${STORE_A}', 'Lifebuoy Soap', 'pcs', 50.00, 22.00, 30.00);
  `);

  // Apply Phase 1, Phase 2, Phase 3 and Phase 4 Migrations
  await db.exec(MIGRATION_PHASE1_SQL);
  await db.exec(MIGRATION_PHASE2_SQL);
  await db.exec(MIGRATION_PHASE3_SQL);
  await db.exec(MIGRATION_PHASE4_SQL);

  return db;
}

test('Phase 4 Tiered Pricing & Price Lists Test Suite', async (t) => {
  const db = await setupDatabase();

  const mockRice = {
    id: ITEM_RICE_KG_A,
    name: 'Basmati Rice',
    unit: 'kg',
    base_unit: 'g',
    stock_unit_factor: 1000,
    sale_unit: 'kg',
    sale_unit_factor: 1000,
    cost_price: 60,
    selling_price: 80,
    current_stock: 50,
    current_stock_base: 50000,
  };

  const riceTiers = [
    {
      id: 'tier-rice-5kg',
      store_id: STORE_A,
      inventory_item_id: ITEM_RICE_KG_A,
      unit: 'kg',
      min_quantity: 5,
      price: 75,
      tier_type: 'tier',
      name: 'Bulk 5kg+',
      is_active: true,
    },
    {
      id: 'tier-rice-20kg',
      store_id: STORE_A,
      inventory_item_id: ITEM_RICE_KG_A,
      unit: 'kg',
      min_quantity: 20,
      price: 70,
      tier_type: 'tier',
      name: 'Bulk 20kg+',
      is_active: true,
    },
  ];

  await t.test('1. Tier boundary conditions (4.999 kg regular vs 5.000 kg tier price)', () => {
    // 4.999 kg: below 5 kg threshold -> receives regular price ₹80/kg
    const resUnder = PricingEngine.evaluateLinePrice(4.999, 'kg', mockRice, {
      tiers: riceTiers,
    });
    assert.equal(resUnder.appliedPriceType, 'base');
    assert.equal(resUnder.unitPrice, 80);
    assert.equal(resUnder.savings, 0);
    assert.equal(resUnder.total, 399.92);

    // 5.000 kg: exactly meets 5 kg threshold -> receives tier price ₹75/kg
    const resExact = PricingEngine.evaluateLinePrice(5.0, 'kg', mockRice, {
      tiers: riceTiers,
    });
    assert.equal(resExact.appliedPriceType, 'tier');
    assert.equal(resExact.unitPrice, 75);
    assert.equal(resExact.priceTierId, 'tier-rice-5kg');
    assert.equal(resExact.savings, 25.0); // 5 * 80 (400) - 5 * 75 (375) = 25
    assert.equal(resExact.total, 375.0);
  });

  await t.test('2. Fractional sale quantities in quantity tiers (5.5 kg in a >= 5 kg tier)', () => {
    const res = PricingEngine.evaluateLinePrice(5.5, 'kg', mockRice, {
      tiers: riceTiers,
    });
    assert.equal(res.appliedPriceType, 'tier');
    assert.equal(res.unitPrice, 75);
    // 5.5 * 75 = 412.50. Original: 5.5 * 80 = 440.00. Savings = 27.50
    assert.equal(res.total, 412.5);
    assert.equal(res.savings, 27.5);
    assert.equal(res.quantityBase, 5500);
    assert.equal(res.stockDelta, 5.5);
  });

  await t.test('3. Multiple sale units (kg tier vs pack tier)', () => {
    // Packaged item: e.g. Flour Pack (unit: 'pack', base_unit: 'g', pack_size_base: 5000)
    const mockPackItem = {
      id: 'pack-flour-id',
      name: 'Atta 5kg Pack',
      unit: 'pack',
      base_unit: 'g',
      pack_size_base: 5000,
      stock_unit_factor: 5000,
      sale_unit: 'pack',
      sale_unit_factor: 5000,
      cost_price: 180,
      selling_price: 220,
      current_stock: 20,
      current_stock_base: 100000,
    };

    const packTiers = [
      {
        id: 'tier-flour-3pack',
        store_id: STORE_A,
        inventory_item_id: 'pack-flour-id',
        unit: 'pack',
        min_quantity: 3,
        price: 205, // ₹205/pack for 3+ packs
        tier_type: 'tier',
        name: 'Bulk 3+ Packs',
        is_active: true,
      },
    ];

    // Buying 1 pack: base price ₹220
    const res1 = PricingEngine.evaluateLinePrice(1, 'pack', mockPackItem, {
      tiers: packTiers,
    });
    assert.equal(res1.appliedPriceType, 'base');
    assert.equal(res1.unitPrice, 220);
    assert.equal(res1.total, 220);
    assert.equal(res1.quantityBase, 5000);

    // Buying 3 packs: tier price ₹205
    const res3 = PricingEngine.evaluateLinePrice(3, 'pack', mockPackItem, {
      tiers: packTiers,
    });
    assert.equal(res3.appliedPriceType, 'tier');
    assert.equal(res3.unitPrice, 205);
    assert.equal(res3.total, 615); // 3 * 205
    assert.equal(res3.savings, 45); // 3 * 220 (660) - 615 = 45
    assert.equal(res3.quantityBase, 15000);
  });

  await t.test('4. Promotional pricing within active date window', () => {
    const now = new Date('2026-11-20T12:00:00Z');
    const promoTiers = [
      ...riceTiers,
      {
        id: 'promo-rice-festival',
        store_id: STORE_A,
        inventory_item_id: ITEM_RICE_KG_A,
        unit: 'kg',
        min_quantity: 1,
        price: 68,
        tier_type: 'promo',
        name: 'Diwali Dhamaka',
        starts_at: '2026-11-15T00:00:00Z',
        ends_at: '2026-11-25T23:59:59Z',
        is_active: true,
      },
    ];

    // Buying 2 kg during active promotion
    const res = PricingEngine.evaluateLinePrice(2, 'kg', mockRice, {
      tiers: promoTiers,
      now,
    });
    assert.equal(res.appliedPriceType, 'promo');
    assert.equal(res.unitPrice, 68);
    // 2 * 68 = 136. Original: 2 * 80 = 160. Savings: 24
    assert.equal(res.total, 136);
    assert.equal(res.savings, 24);
  });

  await t.test('5. Expired promotions (reverting to tier or regular price)', () => {
    const now = new Date('2026-11-20T12:00:00Z');
    const expiredPromoTiers = [
      ...riceTiers,
      {
        id: 'promo-rice-expired',
        store_id: STORE_A,
        inventory_item_id: ITEM_RICE_KG_A,
        unit: 'kg',
        min_quantity: 1,
        price: 65,
        tier_type: 'promo',
        name: 'Old Promo',
        starts_at: '2026-11-01T00:00:00Z',
        ends_at: '2026-11-10T23:59:59Z', // Expired 10 days ago!
        is_active: true,
      },
    ];

    // Buying 2 kg after promo expiry: falls back to regular price ₹80
    const res2kg = PricingEngine.evaluateLinePrice(2, 'kg', mockRice, {
      tiers: expiredPromoTiers,
      now,
    });
    assert.equal(res2kg.appliedPriceType, 'base');
    assert.equal(res2kg.unitPrice, 80);
    assert.equal(res2kg.total, 160);

    // Buying 5 kg after promo expiry: falls back to bulk tier ₹75
    const res5kg = PricingEngine.evaluateLinePrice(5, 'kg', mockRice, {
      tiers: expiredPromoTiers,
      now,
    });
    assert.equal(res5kg.appliedPriceType, 'tier');
    assert.equal(res5kg.unitPrice, 75);
    assert.equal(res5kg.total, 375);
  });

  await t.test('6. Overlapping price tiers (deterministic resolution to highest min_qty)', () => {
    // Customer buys 25 kg. Both 5kg tier (₹75) and 20kg tier (₹70) qualify.
    const res = PricingEngine.evaluateLinePrice(25, 'kg', mockRice, {
      tiers: riceTiers,
    });
    assert.equal(res.appliedPriceType, 'tier');
    assert.equal(res.priceTierId, 'tier-rice-20kg');
    assert.equal(res.unitPrice, 70);
    // 25 * 70 = 1750. Original: 25 * 80 = 2000. Savings: 250
    assert.equal(res.total, 1750);
    assert.equal(res.savings, 250);
  });

  await t.test('7. Discount limits & role-based validation', () => {
    const policy = {
      store_id: STORE_A,
      max_manual_discount_percent: 20, // max 20% discount
      enforce_cost_price_floor: true,
      min_margin_percent: 0,
      allow_cashier_override: true,
    };

    // Rice regular price is ₹80. Cashier tries to override to ₹60 (25% discount > 20% limit)
    assert.throws(
      () => {
        PricingEngine.evaluateLinePrice(1, 'kg', mockRice, {
          policy,
          userRole: 'cashier',
          manualOverride: {
            unitPrice: 60,
            reason: 'Customer request',
          },
        });
      },
      /Manual discount \(25%\) exceeds permitted store limit \(20%\)/
    );

    // Manager applying the exact same 25% discount is allowed
    const managerRes = PricingEngine.evaluateLinePrice(1, 'kg', mockRice, {
      policy,
      userRole: 'manager',
      manualOverride: {
        unitPrice: 60,
        reason: 'Manager special approval',
        userId: MANAGER_USER_ID,
      },
    });
    assert.equal(managerRes.appliedPriceType, 'manual_override');
    assert.equal(managerRes.unitPrice, 60);
    assert.equal(managerRes.overrideReason, 'Manager special approval');
  });

  await t.test('8. Enforcing cost price floor & manager override', () => {
    const policy = {
      store_id: STORE_A,
      max_manual_discount_percent: 50,
      enforce_cost_price_floor: true,
      min_margin_percent: 0,
      allow_cashier_override: true,
    };

    // Cost price is ₹60. Cashier tries to sell at ₹55 (< ₹60)
    assert.throws(
      () => {
        PricingEngine.evaluateLinePrice(1, 'kg', mockRice, {
          policy,
          userRole: 'cashier',
          manualOverride: {
            unitPrice: 55,
            reason: 'Clearance',
          },
        });
      },
      /Selling price \(₹55\) cannot be below cost price \(₹60\)/
    );

    // Manager can authorize selling below cost for clearance
    const managerRes = PricingEngine.evaluateLinePrice(1, 'kg', mockRice, {
      policy,
      userRole: 'manager',
      manualOverride: {
        unitPrice: 55,
        reason: 'Authorized clearance sale',
        userId: MANAGER_USER_ID,
      },
    });
    assert.equal(managerRes.appliedPriceType, 'manual_override');
    assert.equal(managerRes.unitPrice, 55);
  });

  await t.test('9. Manual price overrides and permission snapshots in DB', async () => {
    // Post sale via post_sale_atomic with manual override
    const saleId = '00000000-0000-4000-8000-000000000041';
    const saleNum = 'SALE-20261120-P401';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000041',
        inventory_item_id: ITEM_RICE_KG_A,
        product_name: 'Basmati Rice',
        quantity: 1,
        unit: 'kg',
        unit_factor: 1000,
        base_unit: 'g',
        quantity_base: 1000,
        stock_unit: 'kg',
        stock_unit_factor: 1000,
        sale_unit: 'kg',
        sale_unit_factor: 1000,
        unit_price: 70, // Overridden from 80
        original_price: 80,
        applied_price_type: 'manual_override',
        override_reason: 'Regular customer loyalty',
        override_by: MANAGER_USER_ID,
        discount: 0,
        total: 70,
      },
    ];

    const res = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb, NULL, $6::uuid) AS result`,
      [STORE_A, saleId, saleNum, 'cash', JSON.stringify(items), MANAGER_USER_ID]
    );
    assert.equal(res.rows[0].result.status, 'success');

    // Verify snapshot columns in sale_items
    const itemRow = (await db.query(`SELECT * FROM public.sale_items WHERE id = $1`, [items[0].id])).rows[0];
    assert.equal(itemRow.applied_price_type, 'manual_override');
    assert.equal(Number(itemRow.original_price), 80);
    assert.equal(Number(itemRow.unit_price), 70);
    assert.equal(itemRow.override_reason, 'Regular customer loyalty');
    assert.equal(itemRow.override_by, MANAGER_USER_ID);
  });

  await t.test('10. Historical sale snapshot immutability for pricing fields', async () => {
    const saleItemId = '10000000-0000-4000-8000-000000000041';

    // Attempting to modify applied_price_type must be rejected by trigger
    await assert.rejects(
      async () => {
        await db.query(`UPDATE public.sale_items SET applied_price_type = 'base' WHERE id = $1`, [saleItemId]);
      },
      (err) => {
        assert.match(err.message, /Historical sale snapshots are immutable/i);
        return true;
      }
    );

    // Attempting to modify original_price must be rejected
    await assert.rejects(
      async () => {
        await db.query(`UPDATE public.sale_items SET original_price = 100 WHERE id = $1`, [saleItemId]);
      },
      (err) => {
        assert.match(err.message, /Historical sale snapshots are immutable/i);
        return true;
      }
    );

    // Attempting to modify override_reason must be rejected
    await assert.rejects(
      async () => {
        await db.query(`UPDATE public.sale_items SET override_reason = 'Hacked' WHERE id = $1`, [saleItemId]);
      },
      (err) => {
        assert.match(err.message, /Historical sale snapshots are immutable/i);
        return true;
      }
    );
  });

  await t.test('11. Existing product compatibility (default product without tiers works seamlessly)', () => {
    // Soap has no tiers configured
    const mockSoap = {
      id: ITEM_SOAP_PCS_A,
      name: 'Lifebuoy Soap',
      unit: 'pcs',
      base_unit: 'pcs',
      stock_unit_factor: 1,
      sale_unit: 'pcs',
      sale_unit_factor: 1,
      cost_price: 22,
      selling_price: 30,
      current_stock: 50,
      current_stock_base: 50,
    };

    const res = PricingEngine.evaluateLinePrice(3, 'pcs', mockSoap);
    assert.equal(res.appliedPriceType, 'base');
    assert.equal(res.unitPrice, 30);
    assert.equal(res.total, 90);
    assert.equal(res.savings, 0);
    assert.equal(res.marginPercent, 26.67); // (30 - 22) / 30 = 26.67%
  });

  await t.test('12. Atomic sale posting with tiered pricing in post_sale_atomic', async () => {
    // Seed price tier in DB
    const tierId = '55555555-5555-4555-8555-555555555555';
    await db.exec(`
      INSERT INTO public.product_price_tiers (
        id, store_id, inventory_item_id, unit, min_quantity, price, tier_type, name
      ) VALUES (
        '${tierId}', '${STORE_A}', '${ITEM_OIL_L_A}', 'L', 5, 150.00, 'tier', 'Bulk Oil 5L+'
      );
    `);

    const saleId = '00000000-0000-4000-8000-000000000042';
    const saleNum = 'SALE-20261120-P402';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000042',
        inventory_item_id: ITEM_OIL_L_A,
        product_name: 'Mustard Oil',
        quantity: 5, // 5 L @ 150 = 750
        unit: 'L',
        unit_factor: 1000,
        base_unit: 'ml',
        quantity_base: 5000,
        stock_unit: 'L',
        stock_unit_factor: 1000,
        sale_unit: 'L',
        sale_unit_factor: 1000,
        unit_price: 150,
        original_price: 160,
        applied_price_type: 'tier',
        price_tier_id: tierId,
        discount: 0,
        total: 750,
      },
    ];

    const res = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb) AS result`,
      [STORE_A, saleId, saleNum, 'upi', JSON.stringify(items)]
    );
    assert.equal(res.rows[0].result.status, 'success');
    assert.equal(Number(res.rows[0].result.total_amount), 750);

    // Stock check: Oil started at 30 L, now 25 L (25000 ml base)
    const oilStock = (await db.query(`SELECT current_stock_base, current_stock FROM public.inventory_items WHERE id = $1`, [ITEM_OIL_L_A])).rows[0];
    assert.equal(Number(oilStock.current_stock_base), 25000);
    assert.equal(Number(oilStock.current_stock), 25);
  });

  await t.test('13. Idempotency and offline replay protection', async () => {
    const saleId = '00000000-0000-4000-8000-000000000043';
    const idemKey = 'ffffffff-0000-4000-8000-000000000043';
    const items = [
      {
        id: '10000000-0000-4000-8000-000000000043',
        inventory_item_id: ITEM_SOAP_PCS_A,
        product_name: 'Lifebuoy Soap',
        quantity: 2,
        unit: 'pcs',
        unit_factor: 1,
        base_unit: 'pcs',
        quantity_base: 2,
        stock_unit: 'pcs',
        stock_unit_factor: 1,
        sale_unit: 'pcs',
        sale_unit_factor: 1,
        unit_price: 30,
        original_price: 30,
        applied_price_type: 'base',
        total: 60,
      },
    ];

    // First attempt
    const res1 = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb, $6::uuid) AS result`,
      [STORE_A, saleId, 'SALE-20261120-P403', 'cash', JSON.stringify(items), idemKey]
    );
    assert.equal(res1.rows[0].result.status, 'success');

    // Replay attempt with same key
    const res2 = await db.query(
      `SELECT public.post_sale_atomic($1, $2, $3, $4, $5::jsonb, $6::uuid) AS result`,
      [STORE_A, saleId, 'SALE-20261120-P403', 'cash', JSON.stringify(items), idemKey]
    );
    assert.equal(res2.rows[0].result.status, 'already_processed');
  });

  await t.test('14. English and Hindi translation parity for pricing keys', () => {
    const enPricing = en.pricing;
    const hiPricing = hi.pricing;

    assert.ok(enPricing, 'English pricing dictionary must exist');
    assert.ok(hiPricing, 'Hindi pricing dictionary must exist');

    const expectedKeys = [
      'tierApplied',
      'promoApplied',
      'bulkPrice',
      'wholesalePrice',
      'basePrice',
      'manualOverride',
      'savingsLabel',
      'overridePrompt',
      'overrideReason',
      'overrideReasonPlaceholder',
      'belowCostError',
      'discountLimitError',
      'managerAuthRequired',
      'appliedTierBadge',
    ];

    for (const key of expectedKeys) {
      assert.ok(enPricing[key], `Missing English key pricing.${key}`);
      assert.ok(hiPricing[key], `Missing Hindi key pricing.${key}`);
      assert.notEqual(hiPricing[key].trim(), '', `Empty Hindi key pricing.${key}`);
    }
  });
});
