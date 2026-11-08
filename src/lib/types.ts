export type UnitType = 'pcs' | 'kg' | 'g' | 'L' | 'ml' | 'pack' | 'cup' | 'box' | 'bag' | 'pouch';

export interface Store {
  id: string;
  name: string;
  branch_code: string; // e.g. 'BR-01'
  branch_name: string; // e.g. 'Station Road Branch'
  owner_name: string;
  phone: string;
  address?: string;
  upi_id?: string;
  currency?: string;
  distributor_name?: string;
  distributor_phone?: string;
  created_at?: string;
  updated_at?: string;
}

export interface User {
  id: string;
  name: string;
  phone: string;
  email?: string;
  role: 'owner' | 'manager' | 'shopkeeper';
  avatar?: string;
  auth_provider: 'google' | 'phone' | 'demo';
  store_id: string;
}

export interface InventoryItem {
  id: string;
  store_id: string;
  name: string;
  category: string;
  barcode?: string;
  current_stock: number;
  min_stock_threshold: number;
  unit: UnitType | string;
  cost_price: number;
  selling_price: number;
  expiry_date: string; // YYYY-MM-DD
  batch_number?: string;
  created_at?: string;
  updated_at?: string;
}

export type ExpiryStatus = 'critical' | 'warning' | 'ok'; // Red (<7d), Yellow (<15d), Green (OK)

export interface ItemStatusInfo {
  daysUntilExpiry: number;
  expiryStatus: ExpiryStatus;
  isLowStock: boolean;
  isOutOfStock: boolean;
  statusBadgeColor: {
    bg: string;
    text: string;
    border: string;
    label: string;
  };
}

export interface OcrExtractionResult {
  title: string;
  quantity: number | string;
  unit: string;
  expiry_date: string; // YYYY-MM-DD
  mfg_date?: string;
  mrp?: number;
  cost_price?: number;
  batch_number?: string;
  category?: string;
  barcode?: string;
  raw_text?: string;
  source: 'google-vision-api' | 'kirana-ocr-engine' | 'sample-data';
  confidence: number;
}

export interface DealItemSelection {
  itemId: string;
  item: InventoryItem;
  discountPercent: number;
  dealPrice: number;
}

export interface PurchaseOrderItem {
  itemId: string;
  name: string;
  category: string;
  current_stock: number;
  min_threshold: number;
  suggested_qty: number;
  order_qty: number;
  unit: string;
  unit_cost: number;
  total_cost: number;
}

export interface SupplierPurchaseOrder {
  po_number: string;
  store_id: string;
  store_name: string;
  distributor_name: string;
  distributor_phone: string;
  created_at: string;
  items: PurchaseOrderItem[];
  total_amount: number;
  status: 'draft' | 'sent' | 'completed';
}

export interface SyncEventPayload {
  type: 'ITEM_UPDATED' | 'ITEM_ADDED' | 'ITEM_DELETED' | 'STORE_SWITCHED' | 'BULK_STOCK_RESTORE';
  itemId?: string;
  item?: InventoryItem;
  storeId?: string;
  timestamp: number;
}
