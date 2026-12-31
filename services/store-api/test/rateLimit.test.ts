// Per-visitor limits on the store's open doors.
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../src/db.ts";
import { LIMITS, pruneRates, VIEWER_IP_HEADER } from "../src/rateLimit.ts";
import { handle } from "../src/router.ts";
import { freshDb, makeStore } from "./helpers.ts";

let db: Database;
beforeAll(async () => {
  db = await freshDb();
});

const vip = (store: ReturnType<typeof makeStore>, ip: string, i: number) =>
  handle(store.ctx, {
    method: "POST",
    path: "/api/vip",
    query: new URLSearchParams(),
    headers: { "content-type": "application/json", [VIEWER_IP_HEADER]: ip },
    cookies: {},
    body: { email: `v${i}@example.com` },
  });

describe("limits per visitor", () => {
  it("stops one visitor after the hour's limit, and nobody else", async () => {
    const store = makeStore(db);
    const max = LIMITS["POST /api/vip"]!.perVisitor;
    for (let i = 0; i < max; i++) expect((await vip(store, "203.0.113.5", i)).status).toBe(200);
    expect((await vip(store, "203.0.113.5", 999)).status).toBe(429);
    expect((await vip(store, "203.0.113.6", 1000)).status).toBe(200);
    const { rows } = await db.query<{ bucket: string }>("SELECT bucket FROM store_rate_limits");
    expect(rows.some((r) => r.bucket.includes("203.0.113"))).toBe(false);
  });

  it("forgets counts after a day", async () => {
    await db.query("UPDATE store_rate_limits SET window_start = now() - interval '2 days'");
    await pruneRates(makeStore(db).ctx);
    expect((await db.query("SELECT 1 FROM store_rate_limits")).rows).toEqual([]);
  });
});
