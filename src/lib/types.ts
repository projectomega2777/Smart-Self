import type { BaseUnit } from './units.ts';

export type UnitType = 'pcs' | 'kg' | 'g' | 'L' | 'ml' | 'pack' | 'cup' | 'box' | 'bag' | 'pouch';

/**
 * Conversion metadata shared by every row that can move stock.
 *
 * These fields are optional on purpose: rows written before Phase 1 have no
 * snapshot, and the application must keep reading them without inferring
 * history from current item configuration.
 */
export interface UnitSnapshotFields {
  /** Unit the user actually typed on this line. */
  unit?: string;
  /** Base units (g/ml/pcs) per one `unit`. */
  unit_factor?: number;
  /** Canonical base unit at the time of the transaction. */
  base_unit?: BaseUnit;
  /** Signed or non-negative base quantity, depending on the row. */
  quantity_base?: number;
  /** Inventory stock unit at the time of the transaction. */
  stock_unit?: string;
  /** Base units per one stock unit at the time of the transaction. */
  stock_unit_factor?: number;
}


export interface Store {
  id: string;
  /** Supabase auth user id of the primary store owner. */
  owner_id?: string;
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

export type UserRole = 'owner' | 'manager' | 'cashier' | 'staff';

/**
 * Where a product record came from. This is shown in the UI so a shopkeeper
 * can distinguish demo data, bundled suggestions and their own verified entry.
 */
export type ProductDataSource =
  | 'demo'
  | 'user'
  | 'catalog_suggestion'
  | 'parsed_payload'
  | 'imported';

export type AuthProvider = 'google' | 'email' | 'phone';

export interface User {
  id: string;
  name: string;
  phone: string;
  email?: string;
  role: UserRole;
  avatar?: string;
  auth_provider: AuthProvider;
  store_id: string;
}

export interface StoreMember {
  id: string;
  store_id: string;
  user_id: string;
  role: UserRole;
  created_at: string;
  name?: string;
  email?: string;
  phone?: string;
  status?: 'active' | 'invited';
}

export type StoreInvitationStatus =
  | 'pending'
  | 'accepted'
  | 'revoked'
  | 'expired';

/**
 * An email invitation to join a store. Invitations are created and read
 * through owner-scoped RPCs; the table itself is never written by the client.
 */
export interface StoreInvitation {
  id: string;
  store_id: string;
  email: string;
  role: UserRole;
  invited_by?: string;
  created_at: string;
  expires_at: string;
  accepted_at?: string | null;
  status: StoreInvitationStatus;
  /** Present on `my_store_invitations` responses. */
  store_name?: string;
  invited_by_name?: string;
}

export interface InventoryItem {
  id: string;
  store_id: string;
  name: string;
  category: string;
  barcode?: string;
  current_stock: number;
  /** Authoritative inventory balance stored in canonical base units (NUMERIC(18,3)). */
  current_stock_base?: number;
  min_stock_threshold: number;
  /** Human-facing stock unit. Never change this meaning. */
  unit: UnitType | string;
  /** Canonical arithmetic base unit (g, ml or pcs). */
  base_unit?: BaseUnit;
  /** Base units per one stock unit (kg = 1000, L = 1000, pcs = 1). */
  stock_unit_factor?: number;
  /** Unit used when ordering from suppliers; defaults to the stock unit. */
  purchase_unit?: string;
  purchase_unit_factor?: number;
  /** Unit used at the POS; defaults to the stock unit (Phase 2). */
  sale_unit?: string;
  sale_unit_factor?: number;
  /** Explicit net content of one package unit, in `base_unit`. */
  pack_size_base?: number;
  /** Incremented on every stock change; used for conflict detection. */
  quantity_version?: number;
  cost_price: number;
  selling_price: number;
  expiry_date: string; // YYYY-MM-DD
  batch_number?: string;
  /** Local-only provenance marker. Never sent to Supabase. */
  data_source?: ProductDataSource;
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
  /**
   * Unit of the printed pack size (for example `ml` in "500 ml"). This can
   * differ from `unit`, which is the inventory unit used for stock counts.
   */
  pack_size_unit?: string;
  expiry_date: string; // YYYY-MM-DD
  mfg_date?: string;
  mrp?: number;
  cost_price?: number;
  batch_number?: string;
  category?: string;
  barcode?: string;
  raw_text?: string;
  source: 'google-vision-api' | 'smartself-ocr-engine' | 'sample-data';
  /** Completeness of extraction, not a model confidence score. */
  confidence: number;
  /** Fields that came from the bundled reference rather than the photo. */
  suggested_fields?: string[];
  /** True when a human must confirm or complete the extracted values. */
  requires_manual_verification?: boolean;
  data_source?: 'ocr_text' | 'bundled_catalog';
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

export type ActivityType = 'sale' | 'stock_update' | 'low_stock' | 'member';

export interface DashboardActivity {
  id: string;
  type: ActivityType;
  title: string;
  subtitle: string;
  amount?: number;
  timestamp: string; // ISO string or human-readable relative string
  created_at: number; // millisecond timestamp for sorting
}

export type PriceTierType = 'tier' | 'promo' | 'wholesale';
export type AppliedPriceType = 'base' | 'tier' | 'promo' | 'manual_override';

export interface ProductPriceTier {
  id: string;
  store_id: string;
  inventory_item_id: string;
  unit: string;
  min_quantity: number;
  price: number;
  tier_type: PriceTierType;
  name?: string;
  starts_at?: string | null;
  ends_at?: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface StorePricingPolicy {
  store_id: string;
  max_manual_discount_percent: number;
  enforce_cost_price_floor: boolean;
  min_margin_percent: number;
  allow_cashier_override: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface SaleLineItem {
  id?: string;
  item_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  discount?: number;
  total: number;
  /** Phase 3 unit snapshot */
  unit?: string;
  unit_factor?: number;
  base_unit?: BaseUnit;
  quantity_base?: number;
  stock_unit?: string;
  stock_unit_factor?: number;
  sale_unit?: string;
  sale_unit_factor?: number;
  expected_version?: number;
  /** Phase 4 applied pricing snapshot */
  applied_price_type?: AppliedPriceType;
  price_tier_id?: string | null;
  original_price?: number;
  override_reason?: string | null;
  override_by?: string | null;
  margin_percent?: number | null;
  tier_name?: string | null;
  tier_snapshot?: Record<string, unknown> | null;
}

export interface OfflineAuthorizationTicketEvidence {
  ticket_id?: string;
  ticket_nonce: string;
  device_id: string;
  scope?: string;
  valid_from?: string;
  valid_until?: string;
  signature: string;
}

export interface OfflineAuthorizationTicket {
  id: string;
  store_id: string;
  device_id: string;
  ticket_nonce: string;
  scope: string;
  valid_from: string;
  valid_until: string;
  signature: string;
  issued_by?: string | null;
  used_at?: string | null;
  used_by_sale_id?: string | null;
  created_at: string;
}

export interface SaleTransaction {
  id: string;
  store_id: string;
  sale_number?: string;
  timestamp: string;
  created_at: number;
  items: SaleLineItem[];
  total_amount: number;
  payment_method: 'cash' | 'upi';
  idempotency_key?: string;
  created_by?: string;
  offline_ticket?: OfflineAuthorizationTicketEvidence | null;
  status?: 'completed' | 'cancelled' | 'failed';
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancel_reason?: string | null;
}

export interface SaleTransactionInput {
  id?: string;
  store_id: string;
  sale_number?: string;
  items: SaleLineItem[];
  total_amount: number;
  payment_method: 'cash' | 'upi';
  idempotency_key?: string;
  created_by?: string;
  user_role?: UserRole;
  timestamp?: string;
  created_at?: number;
  offline_ticket?: OfflineAuthorizationTicketEvidence | null;
}

export type ChartTimeRange = '7d' | '30d' | '90d';

// ─── Purchases Module Types ─────────────────────────────────────────────────

export interface Supplier {
  id: string;
  store_id: string;
  name: string;
  contact_person?: string;
  phone?: string;
  email?: string;
  address?: string;
  gst_number?: string;
  categories: string[];
  payment_terms?: string;
  notes?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type PurchaseOrderStatus =
  | 'draft'
  | 'submitted'
  | 'partially_received'
  | 'completed'
  | 'cancelled';

export interface PurchaseOrder {
  id: string;
  store_id: string;
  supplier_id: string;
  po_number: string;
  status: PurchaseOrderStatus;
  subtotal: number;
  tax_amount: number;
  discount_amount: number;
  total_amount: number;
  delivery_notes?: string;
  expected_delivery_date?: string; // YYYY-MM-DD
  created_by?: string;
  created_at: string;
  updated_at: string;
  submitted_at?: string;
  completed_at?: string;
  /** Joined from suppliers table */
  supplier?: Supplier;
  /** Joined from purchase_order_items table */
  items?: PurchaseOrderLineItem[];
}

export interface PurchaseOrderLineItem {
  id: string;
  store_id: string;
  po_id: string;
  inventory_item_id?: string;
  product_name: string;
  sku?: string;
  quantity: number;
  unit: string;
  /** Phase 1 snapshot fields; null until purchasing becomes unit-aware. */
  unit_factor?: number;
  base_unit?: BaseUnit;
  quantity_base?: number;
  stock_unit?: string;
  stock_unit_factor?: number;
  unit_price: number;
  discount: number;
  total: number;
  received_qty: number;
}

export type PurchaseOrderLineItemInput = Omit<
  PurchaseOrderLineItem,
  'id' | 'po_id' | 'store_id'
> & { id?: string };

export type GRNStatus = 'completed' | 'partial';

export interface GoodsReceivedNote {
  id: string;
  store_id: string;
  po_id: string;
  grn_number: string;
  status: GRNStatus;
  received_by?: string;
  received_at: string;
  notes?: string;
  created_at: string;
  /** Joined from grn_items table */
  items?: GRNLineItem[];
}

export interface GRNLineItem {
  id: string;
  store_id: string;
  grn_id: string;
  po_item_id: string;
  inventory_item_id?: string;
  received_qty: number;
  damaged_qty: number;
  notes?: string;
  /** Phase 1 snapshot fields; populated by unit-aware GRN in Phase 3. */
  unit?: string;
  unit_factor?: number;
  base_unit?: BaseUnit;
  quantity_base?: number;
  stock_unit?: string;
  stock_unit_factor?: number;
}

export type GRNLineItemInput = Omit<GRNLineItem, 'id' | 'grn_id' | 'store_id'> & {
  id?: string;
};

export type InvoicePaymentStatus = 'unpaid' | 'partially_paid' | 'paid';
export type PurchasePaymentMethod = 'cash' | 'upi' | 'bank_transfer' | 'cheque';

export interface PurchaseInvoice {
  id: string;
  store_id: string;
  supplier_id: string;
  po_id?: string;
  invoice_number: string;
  invoice_date: string; // YYYY-MM-DD
  due_date?: string;    // YYYY-MM-DD
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  status: InvoicePaymentStatus;
  amount_paid: number;
  notes?: string;
  created_by?: string;
  created_at: string;
  updated_at: string;
  /** Joined from suppliers table */
  supplier?: Supplier;
  /** Joined from purchase_payments table */
  payments?: PurchasePayment[];
}

export interface PurchasePayment {
  id: string;
  store_id: string;
  invoice_id: string;
  amount: number;
  payment_method: PurchasePaymentMethod;
  payment_date: string; // YYYY-MM-DD
  reference?: string;
  notes?: string;
  created_by?: string;
  created_at: string;
}

export type PurchaseInvoiceInput = Omit<
  PurchaseInvoice,
  'id' | 'created_at' | 'updated_at' | 'status' | 'amount_paid' | 'supplier' | 'payments'
> & {
  id?: string;
  status?: InvoicePaymentStatus;
  amount_paid?: number;
};

export type PurchasePaymentInput = Omit<PurchasePayment, 'id' | 'created_at'> & {
  id?: string;
};

export type PurchaseReturnStatus = 'pending' | 'completed' | 'credited';
export type PurchaseReturnReason = 'damaged' | 'expired' | 'wrong_item' | 'quality' | 'other';

export interface PurchaseReturn {
  id: string;
  store_id: string;
  supplier_id: string;
  po_id?: string;
  return_number: string;
  status: PurchaseReturnStatus;
  total_amount: number;
  notes?: string;
  created_by?: string;
  created_at: string;
  updated_at: string;
  /** Joined from suppliers table */
  supplier?: Supplier;
  /** Joined from purchase_return_items table */
  items?: PurchaseReturnLineItem[];
}

export interface PurchaseReturnLineItem {
  id: string;
  store_id: string;
  return_id: string;
  inventory_item_id?: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  reason?: PurchaseReturnReason;
  /** Phase 1 snapshot fields; populated by unit-aware returns in Phase 3. */
  unit?: string;
  unit_factor?: number;
  base_unit?: BaseUnit;
  quantity_base?: number;
  stock_unit?: string;
  stock_unit_factor?: number;
}

export type PurchaseReturnInput = Omit<
  PurchaseReturn,
  'id' | 'created_at' | 'updated_at' | 'items' | 'supplier'
> & {
  id?: string;
};

export type PurchaseReturnLineItemInput = Omit<
  PurchaseReturnLineItem,
  'id' | 'return_id' | 'store_id'
> & {
  id?: string;
};

export type StockMovementType =
  | 'purchase_received'
  | 'purchase_return'
  | 'sale'
  | 'adjustment'
  | 'damage';

export type StockReferenceType = 'grn' | 'return' | 'sale' | 'manual';

export interface StockMovement {
  id: string;
  store_id: string;
  inventory_item_id: string;
  movement_type: StockMovementType;
  /** Positive = stock in, negative = stock out */
  quantity: number;
  reference_type?: StockReferenceType;
  reference_id?: string;
  notes?: string;
  created_by?: string;
  created_at: string;
  /** Phase 1 snapshot fields; legacy movements leave these unset. */
  unit?: string;
  unit_factor?: number;
  base_unit?: BaseUnit;
  quantity_base?: number;
  stock_unit?: string;
  stock_unit_factor?: number;
  /** Base-unit balance after applying this movement, when known. */
  balance_after?: number;
}

