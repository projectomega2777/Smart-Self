-- ============================================================================
-- 20261119_fractional_stock.sql
--
-- Preserve fractional stock quantities (1.5 kg, 2.5 kg, 0.25 L) end to end.
--
-- Problem: `inventory_items.current_stock` was INTEGER, so any fractional
-- quantity written by Quick Add / GRN / returns was rounded by PostgreSQL
-- (or rejected), silently changing real shelf counts.
--
-- The purchases module already stores `stock_movements.quantity`,
-- `goods_received_notes` and purchase line quantities as NUMERIC(10, 2). Only
-- the inventory balance column was integer-typed.
--
-- This migration is additive and lossless:
--   * INTEGER -> NUMERIC(12, 2) never loses existing values.
--   * No rows are deleted, reset, or rewritten.
--   * Existing defaults and NOT NULL constraints are preserved by ALTER TYPE.
--   * Safe to re-run: the conversion is skipped when the column is already
--     numeric.
-- ============================================================================

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'inventory_items'
          AND column_name = 'current_stock'
          AND data_type IN ('smallint', 'integer', 'bigint', 'real', 'double precision')
    ) THEN
        ALTER TABLE public.inventory_items
            ALTER COLUMN current_stock TYPE NUMERIC(12, 2)
            USING current_stock::numeric;
    END IF;
END $$;
