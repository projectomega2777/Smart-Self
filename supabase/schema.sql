-- KiranaAssist Database Schema for Supabase
-- Tables: stores, inventory_items

-- 1. Create stores table
CREATE TABLE IF NOT EXISTS public.stores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL DEFAULT 'Gupta Kirana & General Store',
    owner_name TEXT NOT NULL DEFAULT 'Ramesh Gupta',
    phone TEXT NOT NULL DEFAULT '+91 98765 43210',
    address TEXT DEFAULT 'Shop #4, Main Market, Sector 12',
    upi_id TEXT DEFAULT 'guptakirana@upi',
    currency TEXT DEFAULT '₹',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. Create inventory_items table
CREATE TABLE IF NOT EXISTS public.inventory_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    barcode TEXT,
    current_stock INTEGER NOT NULL DEFAULT 0,
    min_stock_threshold INTEGER NOT NULL DEFAULT 5,
    unit TEXT NOT NULL DEFAULT 'pcs', -- 'pcs', 'kg', 'g', 'L', 'ml', 'pack'
    cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    selling_price NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    expiry_date DATE,
    batch_number TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3. Add Indexes for performance
CREATE INDEX IF NOT EXISTS idx_inventory_store_id ON public.inventory_items(store_id);
CREATE INDEX IF NOT EXISTS idx_inventory_expiry_date ON public.inventory_items(expiry_date);
CREATE INDEX IF NOT EXISTS idx_inventory_current_stock ON public.inventory_items(current_stock);
CREATE INDEX IF NOT EXISTS idx_inventory_category ON public.inventory_items(category);

-- 4. Enable Row Level Security (RLS)
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;

-- Allow public access for local shop demo (or adjust with auth in production)
CREATE POLICY "Allow public read access to stores" ON public.stores
    FOR SELECT USING (true);

CREATE POLICY "Allow public all access to stores" ON public.stores
    FOR ALL USING (true);

CREATE POLICY "Allow public read access to inventory_items" ON public.inventory_items
    FOR SELECT USING (true);

CREATE POLICY "Allow public write access to inventory_items" ON public.inventory_items
    FOR ALL USING (true);

-- 5. Seed Initial Store
INSERT INTO public.stores (id, name, owner_name, phone, address, upi_id)
VALUES (
    'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
    'Shree Ganesh Kirana Store',
    'Piyush Sharma',
    '+91 98234 56789',
    'Plot 14, Station Road, Near Ganesh Mandir',
    'shreeganesh@oksbi'
) ON CONFLICT (id) DO NOTHING;

-- 6. Seed Realistic Indian Kirana Items
INSERT INTO public.inventory_items (store_id, name, category, barcode, current_stock, min_stock_threshold, unit, cost_price, selling_price, expiry_date, batch_number)
VALUES
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Amul Taaza Toned Milk 500ml', 'Dairy & Bakery', '8901262010053', 3, 10, 'pack', 25.00, 28.00, CURRENT_DATE + INTERVAL '2 days', 'MLK-8812'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Britannia Brown Bread 400g', 'Dairy & Bakery', '8901063142211', 2, 6, 'pack', 40.00, 50.00, CURRENT_DATE + INTERVAL '3 days', 'BRD-401'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Mother Dairy Curd 400g', 'Dairy & Bakery', '8901648001017', 4, 8, 'cup', 32.00, 36.00, CURRENT_DATE + INTERVAL '5 days', 'CRD-109'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Aashirvaad Shudh Chakki Atta 5kg', 'Grains & Flour', '8901725181222', 12, 10, 'bag', 210.00, 245.00, CURRENT_DATE + INTERVAL '90 days', 'ATT-2026'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Fortune Sunlite Sunflower Oil 1L', 'Oils & Ghee', '8906007280014', 4, 12, 'pouch', 125.00, 145.00, CURRENT_DATE + INTERVAL '11 days', 'OIL-552'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Tata Salt Iodized 1kg', 'Spices & Seasoning', '8901058852217', 25, 15, 'pack', 22.00, 28.00, CURRENT_DATE + INTERVAL '180 days', 'SLT-900'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Maggi 2-Minute Masala Noodles 70g', 'Snacks & Instant Food', '8901058863008', 6, 20, 'pack', 12.00, 14.00, CURRENT_DATE + INTERVAL '13 days', 'MGI-331'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Parle-G Gold Biscuits 100g', 'Snacks & Instant Food', '8901719101011', 18, 10, 'pack', 8.50, 10.00, CURRENT_DATE + INTERVAL '60 days', 'PLG-771'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Everest Turmeric Powder 100g', 'Spices & Seasoning', '8901786101112', 8, 5, 'box', 30.00, 36.00, CURRENT_DATE + INTERVAL '120 days', 'HAL-201'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Surf Excel Easy Wash Detergent 1kg', 'Household & Cleaning', '8901030381001', 3, 8, 'pack', 115.00, 140.00, CURRENT_DATE + INTERVAL '300 days', 'SRF-882'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Dettol Original Soap 75g (Buy 3 Get 1)', 'Personal Care', '8901396112201', 5, 8, 'pack', 130.00, 160.00, CURRENT_DATE + INTERVAL '240 days', 'DTL-441'),
    ('a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', 'Haldiram Bhujia Sev 200g', 'Snacks & Instant Food', '8904063200114', 1, 10, 'pack', 48.00, 60.00, CURRENT_DATE + INTERVAL '6 days', 'BHU-119')
ON CONFLICT DO NOTHING;
