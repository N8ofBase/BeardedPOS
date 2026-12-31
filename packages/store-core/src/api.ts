// What the store's /api endpoints take and return. Shared by the site and the store server.
import type { LedgerKind } from "./bucks.ts";
import type { CartLine } from "./cart.ts";
import type { Review } from "./reviews.ts";

/** How a web order reaches the shopper. Shipped orders have Square ask for the address. */
export type Delivery = "ship" | "pickup";
export const DELIVERIES: readonly Delivery[] = ["ship", "pickup"];

/** Shipping on a shipped order, in cents, added on Square's payment page. 0 = free shipping. */
export const SHIPPING_CENTS = 0;

export interface CheckoutRequest {
  lines: CartLine[];
  /** Ship it, or pick up free in St. Louis. */
  delivery?: Delivery;
  visitorId?: string;
  /** Beard Bucks rewards to use: 200 Bucks = $5 off each. Signed-in shoppers only. */
  rewards?: number;
}

export interface CheckoutResponse {
  /** Where to send the shopper: Square's payment page, or the preview page when offline. */
  url: string;
  orderId: string;
}

export interface OrderLine {
  productId: string;
  name: string;
  qty: number;
  priceCents: number;
}

/** What the thank-you page may know about an order: no lines, no amounts. */
export interface OrderStatus {
  status: "open" | "paid" | "cancelled";
  /** Once paid, for a signed-in shopper's order: what the order did to their Beard Bucks. */
  bucks?: OrderBucks;
}

export interface OrderBucks {
  earned: number;
  used: number;
  birthday: number;
  /** Only when the shopper who placed it is the one asking. */
  balance?: number;
}

export interface OrderView {
  id: string;
  status: "open" | "paid" | "cancelled";
  lines: OrderLine[];
  subtotalCents: number;
  /** The Beard Bucks reward taken off, in cents (0 when none). */
  discountCents: number;
}

/** A review as staff see it: with the reviewer's email and its status. */
export interface StaffReview extends Review {
  email: string;
  status: "pending" | "approved" | "hidden";
  createdAt: string;
}

export type ReviewAction = "approve" | "hide" | "feature" | "unfeature";

export interface StaffMe {
  email: string;
}

/** Signing in to Behind the Beard with digits, on a device set up for them. */
export interface StaffDevice {
  /** This device's name, or null when it isn't set up. */
  device: string | null;
  /** Who can sign in on it with a PIN. */
  staff: { id: string; name: string }[];
  /** The signed-in person has a PIN already (the register's). */
  hasPin: boolean;
  /** The signed-in person may set this device up. */
  canSetUp: boolean;
}

/** Which Square the store is using: offline (saved catalog), the Sandbox (test money) or live. */
export interface StaffSquare {
  mode: "offline" | "sandbox" | "live";
  /** The Square shop's name and location, once Square answers. */
  merchant?: string;
  location?: string;
  error?: string;
}

export interface CodeResponse {
  sent: true;
  /** Offline only: the code, since no email is sent. */
  devCode?: string;
}

export interface Count {
  label: string;
  count: number;
}

export interface LeftCart {
  visitorId: string;
  lastActivity: string;
  items: { name: string; qty: number }[];
  /** "cart": never started checkout. "checkout": opened Square's page and didn't pay. */
  stoppedAt: "cart" | "checkout";
}

export interface StoreStats {
  days: number;
  visitors: number;
  pageViews: number;
  cartAdds: number;
  checkoutsStarted: number;
  ordersPaid: number;
  paidCents: number;
  topPages: Count[];
  topGames: Count[];
  topClicks: Count[];
  sources: Count[];
  addsByProduct: Count[];
  leftCarts: LeftCart[];
  popup: { shown: number; closed: number; joined: number };
  rolls: number;
  /** Shoppers who joined Beard Buddy (first sign-in). */
  buddyJoins: number;
  reviewsSent: number;
}

/** Errors come back as { error } with a sentence the site can show as is. */
export interface ApiErrorBody {
  error: string;
}

/** One move of a shopper's Beard Bucks, newest first on the account page. */
export interface LedgerEntry {
  kind: LedgerKind;
  bucks: number;
  at: string;
  /** The web order it belongs to, when there is one. */
  orderId: string | null;
  /** Earned or spent in the shop (a register or Square app sale), once the balance is joined. */
  atShop?: boolean;
}

/** A signed-in shopper's Beard Buddy account. */
export interface Account {
  email: string;
  name: string | null;
  /** "YYYY-MM-DD", or null when not given. */
  birthday: string | null;
  /** True once the birthday can't be changed again for now (a year after it was set). */
  birthdayLocked: boolean;
  /** What they can spend now: every entry, less Bucks held by open checkouts. */
  balance: number;
  held: number;
  history: LedgerEntry[];
  /** Only on the sign-in that joined: the welcome gift just added. */
  welcomeBucks?: number;
}

export interface AccountUpdate {
  name?: string;
  birthday?: string | null;
}

/** A shopper on the Beard Buddies tab in Behind the Beard. */
export interface StaffBuddy {
  id: string;
  email: string;
  name: string | null;
  balance: number;
  paidOrders: number;
  lastOrderAt: string | null;
  joinedAt: string;
}
