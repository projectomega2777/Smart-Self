import type { InventoryItem, Store } from './types.ts';
import { CATEGORIES } from './categories.ts';

export { CATEGORIES };

// ─── Demo fixtures ───────────────────────────────────────────────────────────
// These rows exist only for the local/demo experience. They are not verified
// product data: names, barcodes and prices are illustrative and must not be
// presented as an authoritative catalogue. Rows are tagged `data_source:
// 'demo'` so the UI can label them.

// Helper to get formatted YYYY-MM-DD relative to today
function getRelativeDateStr(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const STORE_BRANCHES: Store[] = [
  {
    id: 'store-branch-1',
    name: 'Sharma General Store',
    branch_code: 'BR-01',
    branch_name: 'Branch #1 (Station Road)',
    owner_name: 'Ramesh Sharma',
    phone: '+91 98234 56789',
    address: 'Shop #4, Near Railway Station, Gandhi Chowk',
    upi_id: 'sharmakirana1@oksbi',
    currency: '₹',
    distributor_name: 'M/s Metro Cash & Carry Wholesale',
    distributor_phone: '+91 98111 22334',
  },
  {
    id: 'store-branch-2',
    name: 'Sharma Super Mart',
    branch_code: 'BR-02',
    branch_name: 'Branch #2 (Market Complex)',
    owner_name: 'Ramesh Sharma',
    phone: '+91 98234 56790',
    address: 'Shop #18, Municipal Commercial Complex, Sector 14',
    upi_id: 'sharmakirana2@okicici',
    currency: '₹',
    distributor_name: 'Mahalaxmi FMCG Distributors',
    distributor_phone: '+91 98222 33445',
  },
];

export const INITIAL_STORE: Store = STORE_BRANCHES[0];

export const DISTRIBUTORS = [
  {
    name: 'M/s Metro Cash & Carry Wholesale',
    contactPerson: 'Sanjay Agarwal',
    phone: '+91 98111 22334',
    categories: ['Dairy & Bakery', 'Grains & Flour', 'Oils & Ghee', 'Snacks & Instant'],
    minOrderValue: 2000,
    deliveryDays: 'Same Day / Next Morning',
  },
  {
    name: 'Mahalaxmi FMCG Distributors',
    contactPerson: 'Deepak Patel',
    phone: '+91 98222 33445',
    categories: ['Spices & Staples', 'Cleaning & Household', 'Personal Care'],
    minOrderValue: 1500,
    deliveryDays: 'Every Tuesday & Friday',
  },
  {
    name: 'Kalyan Grocers Wholesaler',
    contactPerson: 'Vikram Singh',
    phone: '+91 98333 44556',
    categories: ['Dairy & Bakery', 'Snacks & Instant', 'Beverages'],
    minOrderValue: 1000,
    deliveryDays: 'Daily 7:00 AM',
  },
];

const DEMO_ITEMS: InventoryItem[] = [
  {
    id: 'item-1',
    store_id: 'store-branch-1',
    name: 'Amul Taaza Toned Milk 500ml',
    category: 'Dairy & Bakery',
    barcode: '8901262010053',
    current_stock: 3,
    min_stock_threshold: 10,
    unit: 'pack',
    cost_price: 25,
    selling_price: 28,
    expiry_date: getRelativeDateStr(2), // 2 days left -> RED (<7d) & LOW STOCK
    batch_number: 'MLK-8812',
  },
  {
    id: 'item-2',
    store_id: 'store-branch-1',
    name: 'Britannia Whole Wheat Brown Bread 400g',
    category: 'Dairy & Bakery',
    barcode: '8901063142211',
    current_stock: 2,
    min_stock_threshold: 6,
    unit: 'pack',
    cost_price: 40,
    selling_price: 50,
    expiry_date: getRelativeDateStr(3), // 3 days left -> RED (<7d) & LOW STOCK
    batch_number: 'BRD-401',
  },
  {
    id: 'item-3',
    store_id: 'store-branch-1',
    name: 'Mother Dairy Fresh Curd 400g',
    category: 'Dairy & Bakery',
    barcode: '8901648001017',
    current_stock: 4,
    min_stock_threshold: 8,
    unit: 'cup',
    cost_price: 32,
    selling_price: 36,
    expiry_date: getRelativeDateStr(5), // 5 days left -> RED (<7d) & LOW STOCK
    batch_number: 'CRD-109',
  },
  {
    id: 'item-4',
    store_id: 'store-branch-1',
    name: 'Fortune Sunlite Refined Sunflower Oil 1L',
    category: 'Oils & Ghee',
    barcode: '8906007280014',
    current_stock: 4,
    min_stock_threshold: 12,
    unit: 'pouch',
    cost_price: 125,
    selling_price: 145,
    expiry_date: getRelativeDateStr(10), // 10 days left -> YELLOW (<15d) & LOW STOCK
    batch_number: 'OIL-552',
  },
  {
    id: 'item-5',
    store_id: 'store-branch-1',
    name: 'Maggi 2-Minute Masala Noodles 70g',
    category: 'Snacks & Instant',
    barcode: '8901058863008',
    current_stock: 7,
    min_stock_threshold: 20,
    unit: 'pack',
    cost_price: 12,
    selling_price: 14,
    expiry_date: getRelativeDateStr(12), // 12 days left -> YELLOW (<15d) & LOW STOCK
    batch_number: 'MGI-331',
  },
  {
    id: 'item-6',
    store_id: 'store-branch-1',
    name: 'Haldiram Nagpur Bhujia Sev 200g',
    category: 'Snacks & Instant',
    barcode: '8904063200114',
    current_stock: 1,
    min_stock_threshold: 8,
    unit: 'pack',
    cost_price: 48,
    selling_price: 60,
    expiry_date: getRelativeDateStr(4), // 4 days left -> RED (<7d) & LOW STOCK
    batch_number: 'BHU-119',
  },
  {
    id: 'item-7',
    store_id: 'store-branch-1',
    name: 'Aashirvaad Shudh Chakki Atta 5kg',
    category: 'Grains & Flour',
    barcode: '8901725181222',
    current_stock: 14,
    min_stock_threshold: 10,
    unit: 'bag',
    cost_price: 210,
    selling_price: 245,
    expiry_date: getRelativeDateStr(90), // 90 days left -> GREEN
    batch_number: 'ATT-2026',
  },
  {
    id: 'item-8',
    store_id: 'store-branch-1',
    name: 'Tata Salt Vacuum Evaporated 1kg',
    category: 'Spices & Staples',
    barcode: '8901058852217',
    current_stock: 28,
    min_stock_threshold: 15,
    unit: 'pack',
    cost_price: 22,
    selling_price: 28,
    expiry_date: getRelativeDateStr(180), // 180 days left -> GREEN
    batch_number: 'SLT-900',
  },
  {
    id: 'item-9',
    store_id: 'store-branch-1',
    name: 'Parle-G Gold Glucose Biscuits 100g',
    category: 'Snacks & Instant',
    barcode: '8901719101011',
    current_stock: 35,
    min_stock_threshold: 15,
    unit: 'pack',
    cost_price: 8.5,
    selling_price: 10,
    expiry_date: getRelativeDateStr(75), // 75 days left -> GREEN
    batch_number: 'PLG-771',
  },
  {
    id: 'item-10',
    store_id: 'store-branch-1',
    name: 'Everest Tikhalal Chilli Powder 100g',
    category: 'Spices & Staples',
    barcode: '8901786101112',
    current_stock: 9,
    min_stock_threshold: 6,
    unit: 'box',
    cost_price: 38,
    selling_price: 45,
    expiry_date: getRelativeDateStr(130), // 130 days left -> GREEN
    batch_number: 'CHL-409',
  },
  {
    id: 'item-11',
    store_id: 'store-branch-1',
    name: 'Surf Excel Easy Wash Detergent Powder 1kg',
    category: 'Cleaning & Household',
    barcode: '8901030381001',
    current_stock: 2,
    min_stock_threshold: 8,
    unit: 'pack',
    cost_price: 115,
    selling_price: 140,
    expiry_date: getRelativeDateStr(320), // 320 days left -> GREEN but LOW STOCK
    batch_number: 'SRF-882',
  },
  {
    id: 'item-12',
    store_id: 'store-branch-1',
    name: 'Dettol Original Bath Soap 75g (Buy 3 Get 1)',
    category: 'Personal Care',
    barcode: '8901396112201',
    current_stock: 6,
    min_stock_threshold: 8,
    unit: 'pack',
    cost_price: 130,
    selling_price: 160,
    expiry_date: getRelativeDateStr(210), // 210 days left -> GREEN & LOW STOCK
    batch_number: 'DTL-441',
  },
  // Branch 2 items (for multi-branch demonstration)
  {
    id: 'item-b2-1',
    store_id: 'store-branch-2',
    name: 'Amul Butter Pasteurised 100g',
    category: 'Dairy & Bakery',
    barcode: '8901262010084',
    current_stock: 2,
    min_stock_threshold: 8,
    unit: 'pack',
    cost_price: 52,
    selling_price: 58,
    expiry_date: getRelativeDateStr(3),
    batch_number: 'BTR-204',
  },
  {
    id: 'item-b2-2',
    store_id: 'store-branch-2',
    name: 'Nestle Everyday Dairy Whitener 400g',
    category: 'Dairy & Bakery',
    barcode: '8901058852999',
    current_stock: 3,
    min_stock_threshold: 6,
    unit: 'pack',
    cost_price: 215,
    selling_price: 250,
    expiry_date: getRelativeDateStr(8),
    batch_number: 'NES-112',
  },
  {
    id: 'item-b2-3',
    store_id: 'store-branch-2',
    name: 'Saffola Gold Pro Healthy Blend Oil 1L',
    category: 'Oils & Ghee',
    barcode: '8906007289999',
    current_stock: 12,
    min_stock_threshold: 8,
    unit: 'pouch',
    cost_price: 155,
    selling_price: 180,
    expiry_date: getRelativeDateStr(140),
    batch_number: 'SAF-901',
  },
];

export const INITIAL_ITEMS: InventoryItem[] = DEMO_ITEMS.map((item) => ({
  ...item,
  data_source: 'demo',
}));
