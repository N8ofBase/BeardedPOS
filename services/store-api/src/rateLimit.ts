// How many times an hour one visitor may use the store's open doors: sign-in codes, signups, reviews,
// checkouts, stats. The limits are generous, since a whole convention can share one address.
// CloudFront says who the visitor is (infra/lib/site-request.ts sets the header on every /api request,
// over anything the visitor sent). Emailed codes also have a limit for everyone together, which holds
// even for someone who gets around CloudFront.
import type { StoreCtx } from "./context.ts";
import { withBusiness } from "./db.ts";
import { sha256 } from "./handlers/codes.ts";
import { HttpError, type ApiRequest } from "./http.ts";

export const VIEWER_IP_HEADER = "x-bbg-viewer-ip";

interface Limit {
  name: string;
  perVisitor: number;
  everyone?: number;
}

const STAFF_CODES: Limit = { name: "staff-code", perVisitor: 15 };
const STAFF_TRIES: Limit = { name: "staff-try", perVisitor: 60 };

/** Limits per hour, by method and path. */
export const LIMITS: Record<string, Limit> = {
  "POST /api/account/code": { name: "buddy-code", perVisitor: 40, everyone: 500 },
  "POST /api/account/session": { name: "buddy-try", perVisitor: 120 },
  "POST /api/vip": { name: "vip", perVisitor: 60 },
  "POST /api/reviews": { name: "review", perVisitor: 20 },
  "POST /api/checkout": { name: "checkout", perVisitor: 60 },
  "POST /api/events": { name: "events", perVisitor: 3000 },
  "POST /api/staff/code": STAFF_CODES,
  "POST /api/pos/code": STAFF_CODES,
  "POST /api/staff/session": STAFF_TRIES,
  "POST /api/pos/session": STAFF_TRIES,
};

/** Counts this request, and refuses it once its visitor (or everyone together) is over the hour's limit. */
export async function checkRate(ctx: StoreCtx, req: ApiRequest): Promise<void> {
  const limit = LIMITS[`${req.method} ${req.path}`];
  if (!limit) return;
  const ip = req.headers[VIEWER_IP_HEADER]?.trim();
  const buckets: [string, number][] = [];
  if (ip) buckets.push([`${limit.name}:${sha256(ip).slice(0, 32)}`, limit.perVisitor]);
  // In development nothing names the visitor and no email goes out.
  if (limit.everyone && ctx.square.mode !== "offline") buckets.push([limit.name, limit.everyone]);
  if (!buckets.length) return;
  const over = await withBusiness(ctx.db, ctx.config.businessId, async (sql) => {
    for (const [bucket, max] of buckets) {
      const { rows } = await sql.query<{ hits: number }>(
        `INSERT INTO store_rate_limits (business_id, bucket, window_start, hits)
         VALUES ($1, $2, date_trunc('hour', now()), 1)
         ON CONFLICT (business_id, bucket, window_start) DO UPDATE SET hits = store_rate_limits.hits + 1
         RETURNING hits`,
        [ctx.config.businessId, bucket],
      );
      if (rows[0]!.hits > max) return bucket;
    }
    return null;
  });
  if (!over) return;
  if (over === limit.name) console.error(`rate limit: ${limit.name} is over its limit for everyone`);
  throw new HttpError(429, "That’s a lot of tries from here. Wait an hour, then try again.");
}

/** Forgets counts more than a day old. */
export async function pruneRates(ctx: StoreCtx): Promise<void> {
  await withBusiness(ctx.db, ctx.config.businessId, (sql) =>
    sql.query("DELETE FROM store_rate_limits WHERE window_start < now() - interval '1 day'"),
  );
}
