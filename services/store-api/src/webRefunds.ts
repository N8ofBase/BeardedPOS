// Refunds made in Square on sales the register didn't ring: website orders, and sales rung only in the
// Square app. The Beard Bucks they earned are taken back, a reward they used comes back once everything
// is refunded, and royalties go down. Each is worked out from the total Square has given back so far, so
// hearing about a refund twice changes nothing.
import { allocate } from "@bearded/core";
import { refundBucks } from "@bearded/store-core";
import type { Sql } from "./db.ts";
import { joinBuddy, registerBucksHere } from "./loyalty.ts";
import { websiteOrderNote } from "./registerStock.ts";
import type { OrderMoney } from "./square/types.ts";

/**
 * The part of a sale's before-tax amount that a refund covers. Square gives one amount with tax and
 * shipping in it, so a part refund counts in proportion.
 */
export function refundedNet(netCents: number, money: OrderMoney): number {
  if (money.refundedCents >= money.paidCents) return netCents;
  return Math.min(netCents, Math.round((netCents * money.refundedCents) / money.paidCents));
}

type Sums = Record<string, number>;

async function sumsFor(sql: Sql, table: string, column: string, id: string): Promise<Sums> {
  const { rows } = await sql.query<{ kind: string; n: number }>(
    `SELECT kind, sum(bucks)::int AS n FROM ${table} WHERE ${column} = $1 GROUP BY kind`,
    [id],
  );
  return Object.fromEntries(rows.map((r) => [r.kind, r.n]));
}

const change = (s: Sums, saleNetCents: number, refundedNetCents: number) =>
  refundBucks({
    saleNetCents,
    refundedNetCents,
    bucksHeld: (s.earn ?? 0) + (s.take_back ?? 0),
    bucksRedeemed: -(s.redeem ?? 0),
    bucksGivenBack: s.give_back ?? 0,
  });

/** Settles what Square has given back on a paid website order. True when something new was. */
export async function settleWebRefund(sql: Sql, orderId: string, money: OrderMoney): Promise<boolean> {
  const order = (
    await sql.query<{
      business_id: string;
      customer_id: string | null;
      subtotal_cents: number;
      discount_cents: number;
      refunded_cents: number;
    }>(
      `SELECT business_id, customer_id, subtotal_cents, discount_cents, refunded_cents
       FROM store_orders WHERE id = $1 AND status = 'paid' FOR UPDATE`,
      [orderId],
    )
  ).rows[0];
  if (!order || money.refundedCents <= order.refunded_cents) return false;
  const net = order.subtotal_cents - order.discount_cents;
  const back = refundedNet(net, money);
  const whole = money.refundedCents >= money.paidCents;

  if (order.customer_id) {
    const registerId = await joinBuddy(sql, order.customer_id);
    if (registerId) await sql.query("SELECT id FROM customers WHERE id = $1 FOR UPDATE", [registerId]);
    const [table, column, holder] = registerId
      ? ["loyalty_ledger", "web_order_id", registerId]
      : ["store_loyalty_ledger", "order_id", order.customer_id];
    const { takeBack, giveBack } = change(await sumsFor(sql, table!, column!, orderId), net, back);
    for (const [kind, bucks] of [
      ["take_back", -takeBack],
      ["give_back", giveBack],
    ] as const)
      if (bucks !== 0)
        await sql.query(
          `INSERT INTO ${table} (business_id, customer_id, kind, bucks, ${column}, note)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [order.business_id, holder, kind, bucks, orderId, websiteOrderNote(orderId)],
        );
  }
  await lowerRoyalties(sql, order.business_id, orderId, back, whole);
  await sql.query("UPDATE store_orders SET refunded_cents = $2 WHERE id = $1", [
    orderId,
    money.refundedCents,
  ]);
  return true;
}

/** Adds what's new since the last refund to web_refund_lines, spread over the order's lines. */
async function lowerRoyalties(
  sql: Sql,
  businessId: string,
  orderId: string,
  back: number,
  whole: boolean,
): Promise<void> {
  const here = await sql.query<{ ok: boolean }>(
    "SELECT to_regclass('public.web_refund_lines') IS NOT NULL AS ok",
  );
  if (!here.rows[0]?.ok) return;
  const { rows: lines } = await sql.query<{
    position: number;
    product_id: string;
    qty: number;
    line_total_cents: number;
    unit_cost_cents: number;
    done_cents: number;
    done_qty: number;
  }>(
    `SELECT w.position, w.product_id, w.qty, w.line_total_cents, w.unit_cost_cents,
            coalesce(sum(r.amount_cents), 0)::int AS done_cents, coalesce(sum(r.qty), 0)::int AS done_qty
     FROM web_sale_lines w
     LEFT JOIN web_refund_lines r
       ON r.business_id = w.business_id AND r.order_id = w.order_id AND r.position = w.position
     WHERE w.order_id = $1 GROUP BY w.id ORDER BY w.position`,
    [orderId],
  );
  // Lines with no register product aren't here; their share of the refund isn't either.
  const order = (
    await sql.query<{ net: number }>(
      "SELECT subtotal_cents - discount_cents AS net FROM store_orders WHERE id = $1",
      [orderId],
    )
  ).rows[0]!;
  const totals = lines.map((l) => l.line_total_cents);
  const counted = totals.reduce((a, b) => a + b, 0);
  const share = whole ? counted : order.net > 0 ? Math.floor((back * counted) / order.net) : 0;
  const shares = allocate(share, totals);
  for (const [i, l] of lines.entries()) {
    const amount = Math.max(0, shares[i]! - l.done_cents);
    const qty = whole ? l.qty - l.done_qty : 0;
    if (amount === 0 && qty === 0) continue;
    await sql.query(
      `INSERT INTO web_refund_lines
         (business_id, order_id, position, product_id, qty, amount_cents, cost_cents, refunded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
      [businessId, orderId, l.position, l.product_id, qty, amount, qty * l.unit_cost_cents],
    );
  }
}

/** Takes back Bucks earned on a sale rung only in the Square app. True when some were. */
export async function settleSquareAppRefund(
  sql: Sql,
  businessId: string,
  sale: { orderId: string; netCents: number },
  money: OrderMoney,
): Promise<boolean> {
  if (money.refundedCents <= 0 || !(await registerBucksHere(sql))) return false;
  const holder = (
    await sql.query<{ customer_id: string }>(
      "SELECT customer_id FROM loyalty_ledger WHERE square_order_id = $1 AND kind = 'earn' LIMIT 1",
      [sale.orderId],
    )
  ).rows[0]?.customer_id;
  if (!holder) return false;
  await sql.query("SELECT id FROM customers WHERE id = $1 FOR UPDATE", [holder]);
  const sums = await sumsFor(sql, "loyalty_ledger", "square_order_id", sale.orderId);
  const { takeBack } = change(sums, sale.netCents, refundedNet(sale.netCents, money));
  if (takeBack === 0) return false;
  await sql.query(
    `INSERT INTO loyalty_ledger (business_id, customer_id, kind, bucks, square_order_id, note)
     VALUES ($1, $2, 'take_back', $3, $4, 'Refunded in the Square app')`,
    [businessId, holder, -takeBack, sale.orderId],
  );
  return true;
}
