// Ends checkouts nobody paid. An open order holds its Beard Bucks and its price for as long as Square's
// payment page works, so the page is switched off first and only then is the order let go: the same
// Bucks can never pay for two orders. Runs every minute on the live store, and for a shopper when they
// open their account or check out again.
import { HOLD_HOURS } from "@bearded/store-core";
import type { StoreCtx } from "./context.ts";
import { withBusiness } from "./db.ts";
import { markPaid } from "./handlers/shop.ts";
import { storeToday } from "./loyalty.ts";

/** Closed in one go; the rest wait for the next minute. */
const AT_ONCE = 10;

export async function closeStaleCheckouts(ctx: StoreCtx, customerId?: string): Promise<number> {
  const { businessId } = ctx.config;
  const { rows } = await withBusiness(ctx.db, businessId, (sql) =>
    sql.query<{ id: string; square_order_id: string | null; square_payment_link_id: string | null }>(
      `SELECT id, square_order_id, square_payment_link_id FROM store_orders
       WHERE status = 'open' AND created_at < now() - make_interval(hours => $1)
         AND ($2::uuid IS NULL OR customer_id = $2)
       ORDER BY created_at LIMIT ${AT_ONCE}`,
      [HOLD_HOURS, customerId ?? null],
    ),
  );
  let closed = 0;
  for (const o of rows) {
    try {
      const paid = async () => !!o.square_order_id && (await ctx.square.orderPaid(o.square_order_id));
      let isPaid = await paid();
      if (!isPaid && o.square_payment_link_id) {
        if (!ctx.square.deletePaymentLink) continue;
        await ctx.square.deletePaymentLink(o.square_payment_link_id);
        // Paid in the moment before the page went away: that still counts.
        isPaid = await paid();
      }
      await withBusiness(ctx.db, businessId, async (sql) => {
        if (isPaid) await markPaid(sql, o.id, storeToday(ctx.now()));
        else
          await sql.query("UPDATE store_orders SET status = 'cancelled' WHERE id = $1 AND status = 'open'", [
            o.id,
          ]);
      });
      closed++;
    } catch (e) {
      // Left open, Bucks still held, and tried again next time.
      console.error(`checkout ${o.id}: couldn't close it`, e);
    }
  }
  return closed;
}
