// Kysely table types. Keep in step with migrations/.
import type { ColumnType, Generated, Selectable } from "kysely";
import type { Role } from "@bearded/core";

type CreatedAt = Generated<Date>;
type UpdatedAt = Generated<Date>;
/** jsonb: read as an object, written as a JSON string. */
type Json<T> = ColumnType<T, string | undefined, string>;

export interface BusinessesTable {
  id: Generated<string>;
  name: string;
  slug: string;
  brand_color: string | null;
  logo_key: string | null;
  /** data:image/… URL, demo mode only (hosted uses logo_key in S3). */
  logo_data: string | null;
  modules: Json<Record<string, boolean>>;
  /** Managers can refund up to this without an owner's OK. */
  refund_approval_cents: Generated<number>;
  /** Starting cash left in the drawer each morning. */
  drawer_float_cents: Generated<number>;
  email_from_name: string | null;
  email_from_address: string | null;
  /** Shown in every bulk email's footer (CAN-SPAM). */
  mailing_address: string | null;
  /** Beard Buddy loyalty is on for this store. */
  loyalty_enabled: Generated<boolean>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface LocationsTable {
  id: Generated<string>;
  business_id: string;
  name: string;
  timezone: Generated<string>;
  /** Thousandths of a percent: 8.875% = 8875. */
  tax_rate_mpct: Generated<number>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface StaffTable {
  id: Generated<string>;
  business_id: string;
  name: string;
  email: string | null;
  role: Role;
  cognito_sub: string | null;
  active: Generated<boolean>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface ProductsTable {
  id: Generated<string>;
  business_id: string;
  sku: string;
  barcode: string | null;
  name: string;
  brand: string | null;
  category: Generated<string>;
  price_cents: number;
  cost_cents: Generated<number>;
  /** What a retailer pays per unit; null when not sold wholesale. */
  wholesale_cents: number | null;
  tax_class: Generated<TaxClass>;
  reorder_at: Generated<number>;
  active: Generated<boolean>;
  import_batch_id: string | null;
  /** The Square item variation this product is, once a sync linked them. */
  square_variation_id: Generated<string | null>;
  /** Square counts this variation's stock, so register stock changes are sent to it. */
  square_tracks_stock: Generated<boolean>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface InventoryLevelsTable {
  business_id: string;
  product_id: string;
  location_id: string;
  on_hand: Generated<number>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface InventoryMovesTable {
  id: Generated<string>;
  business_id: string;
  product_id: string;
  location_id: string;
  qty_change: number;
  reason: MoveReason;
  ref_id: string | null;
  staff_id: string | null;
  note: string | null;
  /** Square already has this change (a count copied from Square, a website order). Not sent back. */
  from_square: Generated<boolean>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
}

export interface AuditLogTable {
  id: Generated<string>;
  business_id: string;
  staff_id: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  before: Json<Record<string, unknown>> | null;
  after: Json<Record<string, unknown>> | null;
  created_at: CreatedAt;
}

/** Postgres date, kept as "YYYY-MM-DD" (see parsers.ts). */
type DateString = string;

export interface CustomersTable {
  id: Generated<string>;
  business_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  birthday: DateString | null;
  sms_opt_in: Generated<boolean>;
  notes: string | null;
  import_batch_id: string | null;
  kind: Generated<CustomerKind>;
  company: string | null;
  wholesale_terms: string | null;
  email_opt_in: Generated<boolean>;
  follow_up_on: DateString | null;
  follow_up_note: string | null;
  /** The matching customer in Square, once a sync linked them. */
  square_customer_id: Generated<string | null>;
  square_email_ok: Generated<boolean | null>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export type CustomerKind = "person" | "retailer";

export interface TagsTable {
  id: Generated<string>;
  business_id: string;
  name: string;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface CustomerTagsTable {
  business_id: string;
  customer_id: string;
  tag_id: string;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
}

export type CustomerEventKind =
  "note" | "vip_signup" | "review" | "order" | "email" | "unsubscribed" | "follow_up";

export interface CustomerEventsTable {
  id: Generated<string>;
  business_id: string;
  customer_id: string;
  kind: CustomerEventKind;
  summary: string;
  ref_id: string | null;
  staff_id: string | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
}

export type LoyaltyKind = "earn" | "birthday" | "redeem" | "take_back" | "give_back" | "adjust" | "welcome";

/** Beard Bucks in and out; a customer's balance is the sum. Append-only. */
export interface LoyaltyLedgerTable {
  id: Generated<string>;
  business_id: string;
  customer_id: string;
  sale_id: string | null;
  kind: LoyaltyKind;
  bucks: number;
  note: string | null;
  staff_id: string | null;
  /** A website order's Bucks (store_orders.id), when the online store shares this database. */
  web_order_id: Generated<string | null>;
  /** A sale rung only in the Square app, matched to this customer. */
  square_order_id: Generated<string | null>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
}

export interface EmailAudienceJson {
  kinds: CustomerKind[];
  anyTags: string[];
  allTags: string[];
  notTags: string[];
}

export type CampaignStatus = "draft" | "scheduled" | "sending" | "sent";

export interface EmailCampaignsTable {
  id: Generated<string>;
  business_id: string;
  subject: string;
  body: string;
  audience: Json<EmailAudienceJson>;
  status: Generated<CampaignStatus>;
  send_at: Date | null;
  sent_at: Date | null;
  created_by: string | null;
  sent_by: string | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export type EmailSendStatus =
  "queued" | "preview" | "sent" | "delivered" | "bounced" | "complained" | "failed";

export interface EmailSendsTable {
  id: Generated<string>;
  business_id: string;
  campaign_id: string;
  customer_id: string;
  to_address: string;
  unsubscribe_token: string;
  status: Generated<EmailSendStatus>;
  ses_message_id: string | null;
  error: string | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export type SuppressionReason = "unsubscribed" | "bounced" | "complained";

export interface EmailSuppressionsTable {
  business_id: string;
  email: string;
  reason: SuppressionReason;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
}

export interface BusinessCountersTable {
  business_id: string;
  name: string;
  value: number;
}

export interface DiscountsTable {
  id: Generated<string>;
  business_id: string;
  name: string;
  code: string | null;
  kind: "percent" | "fixed";
  percent_mpct: number | null;
  amount_cents: number | null;
  scope: Generated<"ticket" | "line">;
  cash_only: Generated<boolean>;
  needs_approval: Generated<boolean>;
  ask_note: Generated<boolean>;
  combinable: Generated<boolean>;
  active: Generated<boolean>;
  archived_at: Date | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export type SaleStatus = "open" | "paid" | "canceled";

export interface SalesTable {
  id: Generated<string>;
  business_id: string;
  location_id: string;
  customer_id: string | null;
  staff_id: string | null;
  /** Null for imported orders. */
  receipt_number: number | null;
  status: Generated<SaleStatus>;
  source: Generated<"register" | "import">;
  /** A wholesale sale is rung for a retailer at wholesale prices. */
  sale_type: Generated<"retail" | "wholesale">;
  subtotal_cents: number;
  discount_cents: Generated<number>;
  tax_cents: Generated<number>;
  total_cents: number;
  tax_rate_mpct: number;
  paid_at: Date | null;
  canceled_at: Date | null;
  refunded_cents: Generated<number>;
  /** Imported orders: the old receipt number, or "date:YYYY-MM-DD". */
  import_key: string | null;
  import_batch_id: string | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface SaleLinesTable {
  id: Generated<string>;
  business_id: string;
  sale_id: string;
  position: number;
  product_id: string | null;
  name: string;
  sku: string | null;
  barcode: string | null;
  tax_class: TaxClass;
  qty: number;
  unit_price_cents: number;
  discount_cents: Generated<number>;
  line_total_cents: number;
  /** The line's share of the sale's tax; null for sales rung before migration 012. */
  tax_cents: number | null;
  /** Our cost per unit when rung; null for lines rung before migration 030. */
  unit_cost_cents: number | null;
  created_at: CreatedAt;
}

export interface SaleDiscountsTable {
  id: Generated<string>;
  business_id: string;
  sale_id: string;
  sale_line_id: string | null;
  discount_id: string | null;
  name: string;
  kind: "percent" | "fixed" | null;
  percent_mpct: number | null;
  amount_cents: number;
  note: string | null;
  applied_by: string | null;
  approved_by: string | null;
  created_at: CreatedAt;
}

export type PaymentStatus = "pending" | "completed" | "declined" | "canceled" | "refunded";

export interface PaymentsTable {
  id: Generated<string>;
  business_id: string;
  sale_id: string;
  method: "card" | "cash";
  provider: "square" | "cash";
  provider_ref: string | null;
  /** The Square POS app hand-off's one-time reference ("pos_…"), which Square hands back. */
  handoff_ref: Generated<string | null>;
  status: PaymentStatus;
  amount_cents: number;
  tendered_cents: number | null;
  change_cents: Generated<number>;
  refunded_cents: Generated<number>;
  staff_id: string | null;
  completed_at: Date | null;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export type RefundReason = "damaged" | "wrong_item" | "changed_mind" | "price_adjustment" | "other";

export interface RefundsTable {
  id: Generated<string>;
  business_id: string;
  sale_id: string;
  staff_id: string | null;
  approved_by: string | null;
  reason: RefundReason;
  note: string | null;
  restock: boolean;
  amount_cents: number;
  tax_cents: number;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
}

export interface RefundLinesTable {
  id: Generated<string>;
  business_id: string;
  refund_id: string;
  sale_line_id: string;
  qty: number;
  amount_cents: number;
  tax_cents: number;
}

export interface RefundPaymentsTable {
  id: Generated<string>;
  business_id: string;
  refund_id: string;
  payment_id: string;
  method: "card" | "cash";
  amount_cents: number;
  provider_ref: string | null;
}

export interface ReceiptOutboxTable {
  id: Generated<string>;
  business_id: string;
  sale_id: string;
  channel: "email" | "sms";
  to_address: string;
  subject: string | null;
  body: string;
  status: Generated<"preview" | "queued" | "sent" | "failed">;
  created_by: string | null;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export type ImportType = "customers" | "products" | "orders";
export type ImportEntity = "customer" | "product" | "stock" | "sale";

export interface CustomerLoginCodesTable {
  id: Generated<string>;
  business_id: string;
  contact: string;
  code_hash: string;
  expires_at: Date;
  attempts: Generated<number>;
  used_at: Date | null;
  created_at: CreatedAt;
}

export interface PosStaffCodesTable {
  id: Generated<string>;
  business_id: string;
  email: string;
  code_hash: string;
  expires_at: Date;
  attempts: Generated<number>;
  used_at: Date | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface PosStaffSessionsTable {
  id: Generated<string>;
  business_id: string;
  staff_id: string;
  token_hash: string;
  expires_at: Date;
  /** Set for a PIN sign-in: the tablet it happened on. */
  tablet_id: string | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface StaffPinsTable {
  business_id: string;
  staff_id: string;
  pin_hash: string;
  failed_tries: Generated<number>;
  locked_until: Date | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface PosTabletsTable {
  id: Generated<string>;
  business_id: string;
  name: string;
  token_hash: string;
  set_up_by: string;
  expires_at: Date;
  last_used_at: Date | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface CustomerSessionsTable {
  id: Generated<string>;
  business_id: string;
  customer_id: string;
  token_hash: string;
  expires_at: Date;
  last_seen_at: Generated<Date>;
  created_at: CreatedAt;
}

export interface DrawerCountsTable {
  id: Generated<string>;
  business_id: string;
  location_id: string;
  business_date: string;
  staff_id: string | null;
  starting_cents: number;
  cash_in_cents: number;
  cash_out_cents: number;
  expected_cents: number;
  counted_cents: number;
  over_short_cents: number;
  card_cents: number;
  denominations: Json<Record<string, number>> | null;
  note: string | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
}
export type ImportOp = "created" | "updated" | "moved";

export interface ImportBatchesTable {
  id: Generated<string>;
  business_id: string;
  type: ImportType;
  file_name: string;
  staff_id: string | null;
  status: Generated<"running" | "done" | "undone">;
  total_rows: Generated<number>;
  created: Generated<number>;
  updated: Generated<number>;
  skipped: Generated<number>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
  finished_at: Date | null;
  undone_at: Date | null;
}

export interface ImportChangesTable {
  id: Generated<string>;
  business_id: string;
  batch_id: string;
  seq: Generated<string>;
  entity: ImportEntity;
  entity_id: string;
  op: ImportOp;
  before: Json<Record<string, unknown>> | null;
  after: Json<Record<string, unknown>> | null;
  created_at: CreatedAt;
}

export interface DemoSeedPartsTable {
  business_id: string;
  part: string;
  seeded_at: Generated<Date>;
}

export type TaxClass = "standard" | "exempt";
export type MoveReason = "sale" | "receive" | "adjust" | "return";

export interface SquareStockSendsTable {
  id: Generated<string>;
  business_id: string;
  move_id: string;
  product_id: string;
  square_variation_id: string;
  qty_change: number;
  status: Generated<"waiting" | "sent" | "failed">;
  tries: Generated<number>;
  last_error: string | null;
  sent_at: Date | null;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface SquareSyncRunsTable {
  id: Generated<string>;
  business_id: string;
  staff_id: string | null;
  summary: Json<Record<string, unknown>>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

/** Someone who earns royalties on games: a designer, an artist. */
export interface RoyaltyPayeesTable {
  id: Generated<string>;
  business_id: string;
  name: string;
  email: string | null;
  notes: string | null;
  active: Generated<boolean>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

/** Who earns what on one game. Rates are thousandths of a percent: 7.5% = 7500. */
export interface GameRoyaltiesTable {
  id: Generated<string>;
  business_id: string;
  product_id: string;
  payee_id: string;
  basis: Generated<"profit" | "sales">;
  retail_mpct: Generated<number>;
  online_mpct: Generated<number>;
  wholesale_mpct: Generated<number>;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

/** A paid website order's line, matched to a register product. Totals are before tax. */
export interface WebSaleLinesTable {
  id: Generated<string>;
  business_id: string;
  order_id: string;
  position: number;
  product_id: string;
  qty: number;
  line_total_cents: number;
  unit_cost_cents: number;
  sold_at: Date;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

/** Money given back on website orders, by line. */
export interface WebRefundLinesTable {
  id: Generated<string>;
  business_id: string;
  order_id: string;
  position: number;
  product_id: string;
  qty: number;
  amount_cents: number;
  cost_cents: number;
  refunded_at: Date;
  is_demo: Generated<boolean>;
  created_at: CreatedAt;
  updated_at: UpdatedAt;
}

export interface DB {
  businesses: BusinessesTable;
  locations: LocationsTable;
  staff: StaffTable;
  pos_staff_codes: PosStaffCodesTable;
  pos_staff_sessions: PosStaffSessionsTable;
  staff_pins: StaffPinsTable;
  pos_tablets: PosTabletsTable;
  products: ProductsTable;
  square_stock_sends: SquareStockSendsTable;
  square_sync_runs: SquareSyncRunsTable;
  inventory_levels: InventoryLevelsTable;
  inventory_moves: InventoryMovesTable;
  audit_log: AuditLogTable;
  customers: CustomersTable;
  demo_seed_parts: DemoSeedPartsTable;
  import_batches: ImportBatchesTable;
  import_changes: ImportChangesTable;
  business_counters: BusinessCountersTable;
  discounts: DiscountsTable;
  sales: SalesTable;
  sale_lines: SaleLinesTable;
  sale_discounts: SaleDiscountsTable;
  payments: PaymentsTable;
  refunds: RefundsTable;
  refund_lines: RefundLinesTable;
  refund_payments: RefundPaymentsTable;
  receipt_outbox: ReceiptOutboxTable;
  drawer_counts: DrawerCountsTable;
  customer_login_codes: CustomerLoginCodesTable;
  customer_sessions: CustomerSessionsTable;
  tags: TagsTable;
  customer_tags: CustomerTagsTable;
  customer_events: CustomerEventsTable;
  email_campaigns: EmailCampaignsTable;
  email_sends: EmailSendsTable;
  email_suppressions: EmailSuppressionsTable;
  loyalty_ledger: LoyaltyLedgerTable;
  royalty_payees: RoyaltyPayeesTable;
  game_royalties: GameRoyaltiesTable;
  web_sale_lines: WebSaleLinesTable;
  web_refund_lines: WebRefundLinesTable;
}

export type Business = Selectable<BusinessesTable>;
export type Location = Selectable<LocationsTable>;
export type Staff = Selectable<StaffTable>;
export type Product = Selectable<ProductsTable>;
