// Square over its REST API: the Sandbox for now, the real account once N8 says so. Plain fetch, no
// SDK. The access token comes from the server's environment and never reaches the browser.
import { createHash } from "node:crypto";
import { REWARD_NAME, type SquareCatalog, type SquareItem } from "@bearded/store-core";
import type { OrderMoney, SquareAppSale, SquareStore } from "./types.ts";

export const SQUARE_VERSION = "2024-12-18";
export const SQUARE_URLS = {
  sandbox: "https://connect.squareupsandbox.com",
  live: "https://connect.squareup.com",
} as const;

/** How long a catalog read is reused, so a busy page doesn't call Square on every visit. */
export const CATALOG_SECONDS = 60;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface SquareApiOptions {
  mode: "sandbox" | "live";
  token: string;
  /** The store's Square location; when left out, the account's main location. */
  locationId?: string;
  fetch?: Fetch;
  now?: () => number;
}

// No constructor parameter properties here or below: the seed script runs on Node's type stripping.
export class SquareApiError extends Error {
  readonly status: number;
  readonly codes: string[];
  constructor(status: number, codes: string[], message: string) {
    super(message);
    this.status = status;
    this.codes = codes;
  }
}

// Only the fields the store reads.
interface Money {
  amount?: number;
  currency?: string;
}
export interface CatalogObject {
  type: string;
  id: string;
  is_deleted?: boolean;
  present_at_all_locations?: boolean;
  present_at_location_ids?: string[];
  absent_at_location_ids?: string[];
  item_data?: {
    name?: string;
    /** Archived in Square's dashboard: kept for reports, no longer sold. */
    is_archived?: boolean;
    product_type?: string;
    category_id?: string;
    categories?: { id?: string }[];
    reporting_category?: { id?: string };
    image_ids?: string[];
    variations?: CatalogObject[];
  };
  item_variation_data?: {
    name?: string;
    pricing_type?: string;
    price_money?: Money;
    track_inventory?: boolean;
    location_overrides?: {
      location_id?: string;
      track_inventory?: boolean;
      /** Square's "sold out" mark at that location, set by hand or when tracked stock runs out. */
      sold_out?: boolean;
      /** A by-hand mark can end on its own: past this time the item is back. */
      sold_out_valid_until?: string;
    }[];
  };
  image_data?: { url?: string };
  category_data?: { name?: string };
}
interface SquareOrder {
  id: string;
  state?: string;
  tenders?: unknown[];
  net_amount_due_money?: Money;
  total_money?: Money;
}

/** What appSale() reads from a Square order. */
interface AppOrder {
  id: string;
  state?: string;
  location_id?: string;
  customer_id?: string;
  tenders?: { id?: string; note?: string; customer_id?: string }[];
  total_money?: Money;
  total_tax_money?: Money;
  total_tip_money?: Money;
  total_service_charge_money?: Money;
}

const soldAt = (o: CatalogObject, location: string) =>
  !o.is_deleted &&
  (o.present_at_all_locations
    ? !(o.absent_at_location_ids ?? []).includes(location)
    : (o.present_at_location_ids ?? []).includes(location));

/** Paid in full: Square took a payment and nothing is left to pay. Payment-link orders stay OPEN until fulfilled. */
export const orderIsPaid = (o: SquareOrder) =>
  o.state === "COMPLETED" ||
  (o.state === "OPEN" && (o.tenders?.length ?? 0) > 0 && (o.net_amount_due_money?.amount ?? 1) === 0);

/** Turns Square catalog objects and stock counts into the store's catalog shape. */
export function toCatalog(
  objects: CatalogObject[],
  counts: Map<string, number>,
  locationId: string,
  capturedAt: string,
): SquareCatalog {
  const images = new Map(
    objects.filter((o) => o.type === "IMAGE" && o.image_data?.url).map((o) => [o.id, o.image_data!.url!]),
  );
  const categories = new Map(
    objects
      .filter((o) => o.type === "CATEGORY" && o.category_data?.name)
      .map((o) => [o.id, o.category_data!.name!]),
  );
  const items: SquareItem[] = [];
  let currency = "USD";
  for (const item of objects) {
    if (item.type !== "ITEM" || !item.item_data || item.item_data.is_archived || !soldAt(item, locationId))
      continue;
    const data = item.item_data;
    const categoryId = data.reporting_category?.id ?? data.categories?.[0]?.id ?? data.category_id;
    const category = (categoryId && categories.get(categoryId)) || null;
    for (const v of data.variations ?? []) {
      const vd = v.item_variation_data;
      if (!vd || !soldAt(v, locationId)) continue;
      const fixed = vd.pricing_type !== "VARIABLE_PRICING" && Number.isInteger(vd.price_money?.amount);
      if (vd.price_money?.currency) currency = vd.price_money.currency;
      const override = vd.location_overrides?.find((l) => l.location_id === locationId);
      const tracksStock = override?.track_inventory ?? vd.track_inventory ?? false;
      const until = override?.sold_out_valid_until ? Date.parse(override.sold_out_valid_until) : NaN;
      const soldOut = override?.sold_out === true && !(until <= Date.parse(capturedAt));
      items.push({
        itemId: item.id,
        variationId: v.id,
        name: data.name ?? "",
        variationName: vd.name ?? null,
        productType: data.product_type ?? "REGULAR",
        priceCents: fixed ? vd.price_money!.amount! : null,
        tracksStock,
        stock: tracksStock ? (counts.get(v.id) ?? 0) : null,
        imageUrl: images.get(data.image_ids?.[0] ?? "") ?? null,
        category,
        ...(soldOut ? { soldOut } : {}),
      });
    }
  }
  return { capturedAt, locationId, currency, items };
}

export class SquareApiStore implements SquareStore {
  readonly mode: "sandbox" | "live";
  private readonly base: string;
  private readonly fetchFn: Fetch;
  private readonly now: () => number;
  private location: Promise<string> | undefined;
  private cached: { at: number; value: Promise<SquareCatalog> } | undefined;

  private readonly opts: SquareApiOptions;

  constructor(opts: SquareApiOptions) {
    if (!opts.token) throw new Error("A Square access token is required.");
    this.opts = opts;
    this.mode = opts.mode;
    this.base = SQUARE_URLS[opts.mode];
    // A Square call that hangs fails after 10 seconds, so the request (and the log) says why.
    this.fetchFn =
      opts.fetch ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }));
    this.now = opts.now ?? Date.now;
    if (opts.locationId) this.location = Promise.resolve(opts.locationId);
  }

  async call<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(`${this.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.opts.token}`,
        "Square-Version": SQUARE_VERSION,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as T & {
      errors?: { code?: string; detail?: string }[];
    };
    if (!res.ok) {
      const errors = data.errors ?? [];
      throw new SquareApiError(
        res.status,
        errors.map((e) => e.code ?? "UNKNOWN"),
        `Square ${method} ${path} failed (${res.status}): ${errors.map((e) => e.detail ?? e.code).join("; ")}`,
      );
    }
    return data;
  }

  locationId(): Promise<string> {
    this.location ??= this.call<{ location?: { id: string } }>("GET", "/v2/locations/main").then((r) => {
      if (!r.location?.id) throw new Error("This Square account has no main location.");
      return r.location.id;
    });
    return this.location;
  }

  async account(): Promise<{ merchant: string; location: string }> {
    const [me, location] = await Promise.all([
      this.call<{ merchant?: { business_name?: string; id?: string } }>("GET", "/v2/merchants/me"),
      this.locationId().then((id) =>
        this.call<{ location?: { name?: string; id?: string } }>(
          "GET",
          `/v2/locations/${encodeURIComponent(id)}`,
        ),
      ),
    ]);
    return {
      merchant: me.merchant?.business_name ?? me.merchant?.id ?? "unknown",
      location: location.location?.name ?? location.location?.id ?? "unknown",
    };
  }

  catalog(): Promise<SquareCatalog> {
    const at = this.now();
    if (this.cached && at - this.cached.at < CATALOG_SECONDS * 1000) return this.cached.value;
    const value = this.readCatalog(at);
    this.cached = { at, value };
    value.catch(() => {
      if (this.cached?.value === value) this.cached = undefined;
    });
    return value;
  }

  private async readCatalog(at: number): Promise<SquareCatalog> {
    const locationId = await this.locationId();
    const objects: CatalogObject[] = [];
    let cursor: string | undefined;
    do {
      const q = new URLSearchParams({ types: "ITEM,IMAGE,CATEGORY" });
      if (cursor) q.set("cursor", cursor);
      const page = await this.call<{ objects?: CatalogObject[]; cursor?: string }>(
        "GET",
        `/v2/catalog/list?${q}`,
      );
      objects.push(...(page.objects ?? []));
      cursor = page.cursor;
    } while (cursor);

    const tracked = objects
      .filter((o) => o.type === "ITEM")
      .flatMap((o) => o.item_data?.variations ?? [])
      .map((v) => v.id);
    const counts = new Map<string, number>();
    for (let i = 0; i < tracked.length; i += 500) {
      let countCursor: string | undefined;
      do {
        const page = await this.call<{
          counts?: { catalog_object_id: string; state: string; quantity?: string }[];
          cursor?: string;
        }>("POST", "/v2/inventory/counts/batch-retrieve", {
          catalog_object_ids: tracked.slice(i, i + 500),
          location_ids: [locationId],
          states: ["IN_STOCK"],
          cursor: countCursor,
        });
        for (const c of page.counts ?? [])
          counts.set(c.catalog_object_id, Math.max(0, Math.floor(Number(c.quantity ?? 0))));
        countCursor = page.cursor;
      } while (countCursor);
    }
    const catalog = toCatalog(objects, counts, locationId, new Date(at).toISOString());
    // The live store is the shop's own Square account, so everything in it shows.
    return this.mode === "live" ? { ...catalog, everyItem: true } : catalog;
  }

  async createPaymentLink(order: {
    id: string;
    lines: { productId: string; qty: number }[];
    redirectUrl: string;
    discountCents?: number;
    buyerEmail?: string;
    currency?: string;
    delivery?: "ship" | "pickup";
    shippingCents?: number;
  }) {
    const discount = order.discountCents ?? 0;
    const r = await this.call<{ payment_link: { id: string; url: string; order_id?: string } }>(
      "POST",
      "/v2/online-checkout/payment-links",
      {
        // Our order id: a retry of the same checkout gets the same link instead of a second order.
        idempotency_key: order.id,
        order: {
          location_id: await this.locationId(),
          reference_id: order.id,
          // Shows on the order in Square, so staff can see at a glance which orders to mail.
          ...(order.delivery
            ? { ticket_name: order.delivery === "ship" ? "Ship it" : "Pickup in St. Louis" }
            : {}),
          line_items: order.lines.map((l) => ({ catalog_object_id: l.productId, quantity: String(l.qty) })),
          pricing_options: { auto_apply_taxes: true },
          // Beard Bucks: one fixed discount on the whole order, so Square taxes what's left.
          ...(discount > 0
            ? {
                discounts: [
                  {
                    uid: "beard-bucks",
                    name: REWARD_NAME,
                    type: "FIXED_AMOUNT",
                    amount_money: { amount: discount, currency: order.currency ?? "USD" },
                    scope: "ORDER",
                  },
                ],
              }
            : {}),
        },
        checkout_options: {
          redirect_url: order.redirectUrl,
          // Square's page asks for the address and keeps it with the order; we never store it.
          ...(order.delivery === "ship" ? { ask_for_shipping_address: true } : {}),
          ...(order.delivery === "ship" && (order.shippingCents ?? 0) > 0
            ? {
                shipping_fee: {
                  name: "Shipping",
                  charge: { amount: order.shippingCents, currency: order.currency ?? "USD" },
                },
              }
            : {}),
        },
        ...(order.buyerEmail ? { pre_populated_data: { buyer_email: order.buyerEmail } } : {}),
      },
    );
    return {
      url: r.payment_link.url,
      squareOrderId: r.payment_link.order_id ?? null,
      paymentLinkId: r.payment_link.id,
    };
  }

  /** Whether Square's order for a checkout has been paid. */
  async orderPaid(squareOrderId: string): Promise<boolean> {
    const r = await this.call<{ order?: SquareOrder }>(
      "GET",
      `/v2/orders/${encodeURIComponent(squareOrderId)}`,
    );
    return !!r.order && orderIsPaid(r.order);
  }

  async deletePaymentLink(paymentLinkId: string): Promise<void> {
    try {
      await this.call("DELETE", `/v2/online-checkout/payment-links/${encodeURIComponent(paymentLinkId)}`);
    } catch (e) {
      if (!(e instanceof SquareApiError && e.status === 404)) throw e;
    }
  }

  async orderMoney(squareOrderId: string): Promise<OrderMoney> {
    const { order } = await this.call<{ order?: AppOrder }>(
      "GET",
      `/v2/orders/${encodeURIComponent(squareOrderId)}`,
    );
    const out = { paidCents: 0, refundedCents: 0 };
    for (const t of order?.tenders ?? []) {
      if (!t.id) continue;
      const { payment } = await this.call<{
        payment?: { amount_money?: Money; total_money?: Money; refunded_money?: Money };
      }>("GET", `/v2/payments/${encodeURIComponent(t.id)}`);
      out.paidCents += payment?.total_money?.amount ?? payment?.amount_money?.amount ?? 0;
      out.refundedCents += payment?.refunded_money?.amount ?? 0;
    }
    return out;
  }

  async paymentOrder(paymentId: string): Promise<string | null> {
    const r = await this.call<{ payment?: { order_id?: string } }>(
      "GET",
      `/v2/payments/${encodeURIComponent(paymentId)}`,
    );
    return r.payment?.order_id ?? null;
  }

  async appSale(squareOrderId: string): Promise<SquareAppSale | null> {
    let order: AppOrder | undefined;
    try {
      order = (
        await this.call<{ order?: AppOrder }>("GET", `/v2/orders/${encodeURIComponent(squareOrderId)}`)
      ).order;
    } catch (e) {
      if (e instanceof SquareApiError && e.status === 404) return null;
      throw e;
    }
    if (!order || order.state !== "COMPLETED" || order.location_id !== (await this.locationId())) return null;
    const tenders = order.tenders ?? [];
    const customerId = order.customer_id ?? tenders.find((t) => t.customer_id)?.customer_id;
    let customer: SquareAppSale["customer"] = null;
    if (customerId) {
      try {
        const c = (
          await this.call<{ customer?: { email_address?: string; phone_number?: string } }>(
            "GET",
            `/v2/customers/${encodeURIComponent(customerId)}`,
          )
        ).customer;
        if (c) customer = { email: c.email_address ?? null, phone: c.phone_number ?? null };
      } catch (e) {
        if (!(e instanceof SquareApiError && e.status === 404)) throw e;
      }
    }
    const amount = (m?: Money) => m?.amount ?? 0;
    return {
      orderId: order.id,
      paymentIds: tenders.map((t) => t.id).filter((id): id is string => !!id),
      notes: tenders.map((t) => t.note).filter((n): n is string => !!n),
      netCents: Math.max(
        0,
        amount(order.total_money) -
          amount(order.total_tax_money) -
          amount(order.total_tip_money) -
          amount(order.total_service_charge_money),
      ),
      customer,
    };
  }

  private async customerIds(email: string): Promise<string[]> {
    const r = await this.call<{ customers?: { id: string }[] }>("POST", "/v2/customers/search", {
      query: { filter: { email_address: { exact: email } } },
      limit: 10,
    });
    return (r.customers ?? []).map((c) => c.id);
  }

  async upsertCustomer(email: string): Promise<void> {
    if ((await this.customerIds(email)).length > 0) return;
    await this.call("POST", "/v2/customers", {
      // One customer per email even if two signups race. Square caps keys at 45 characters.
      idempotency_key: `bbg-vip-${createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 36)}`,
      email_address: email,
      note: "Joined the VIP list on the website.",
    });
  }

  async hasPaidOrder(email: string): Promise<boolean> {
    const ids = await this.customerIds(email);
    if (ids.length === 0) return false;
    const r = await this.call<{ orders?: SquareOrder[] }>("POST", "/v2/orders/search", {
      location_ids: [await this.locationId()],
      query: { filter: { customer_filter: { customer_ids: ids } } },
      limit: 50,
    });
    return (r.orders ?? []).some(orderIsPaid);
  }
}
