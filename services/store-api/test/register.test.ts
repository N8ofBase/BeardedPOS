// The hosted register under /api/pos: staff sign-in, calls by handler name with the role from the
// session, and the store's business set up beside the online store's tables in one database.
import type { StaffDevice } from "@bearded/store-core";
import { sha256 } from "../src/handlers/codes.ts";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createDb, ensureStore, migrate as migrateRegister, PGLITE_OPTIONS } from "@bearded/db";
import type { CheckoutResult, PaymentResult } from "@bearded/api";
import { migrate as migrateStore, withBusiness, type Database } from "../src/db.ts";
import { storeItems, storeSetup } from "../src/register-postgres.ts";
import { catchUpRegisterStock } from "../src/registerStock.ts";
import { loadSnapshot } from "../src/square/snapshot.ts";
import { BIZ_A, BIZ_B, makeStore, signInStaff, type TestStore } from "./helpers.ts";

const N8 = "n8gr8@prismcortex.net";
const ENV = { POS_OWNERS: `N8 <${N8}>, Adam <adam@beardedboardgames.com>`, POS_DEMO_STOCK: "100" };

let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite(PGLITE_OPTIONS);
  // The order the Lambda uses: the register's tables, then the store's, then the store's setup.
  await migrateRegister(pg);
  await migrateStore(pg as unknown as Database);
  const pos = createDb(pg);
  await ensureStore(pos, storeSetup(ENV, BIZ_A, loadSnapshot()));
  await ensureStore(pos, storeSetup(ENV, BIZ_A, loadSnapshot())); // a second cold start changes nothing
  await ensureStore(pos, { ...storeSetup({ POS_OWNERS: "Other <owner@b.example>" }, BIZ_B), slug: "other" });
});

function register(businessId = BIZ_A): TestStore {
  const store = makeStore(pg as unknown as Database, { businessId, square: undefined });
  store.ctx.pos = createDb(pg);
  return store;
}

async function signInPos(store: TestStore, email = N8) {
  const sent = (await store.call("POST", "/api/pos/code", { email })).body as { devCode: string };
  const res = await store.call("POST", "/api/pos/session", { email, code: sent.devCode });
  expect(res.status).toBe(200);
  return { bbg_pos: /bbg_pos=([^;]+)/.exec(res.headers!["Set-Cookie"]!)![1]! };
}

let n = 0;
/** A new owner each time, so no one email runs into the five-codes-an-hour limit. */
async function signInOwner(store: TestStore) {
  const email = `owner${++n}@bearded.example`;
  await pg.query("INSERT INTO staff (business_id, name, email, role) VALUES ($1, $2, $3, 'owner')", [
    store.ctx.config.businessId,
    `Owner ${n}`,
    email,
  ]);
  return signInPos(store, email);
}

const call = (store: TestStore, jar: Record<string, string>, name: string, input?: unknown) =>
  store.call("POST", `/api/pos/call/${name}`, input === undefined ? {} : { input }, jar);

describe("register sign-in", () => {
  it("sends codes only to active staff, and the session cookie stays on /api/pos", async () => {
    const store = register();
    expect((await store.call("POST", "/api/pos/code", { email: "stranger@example.com" })).body).toEqual({
      sent: true,
    });
    expect(store.mail).toEqual([]);
    const jar = await signInPos(store, N8.toUpperCase());
    expect(store.mail[0]).toMatchObject({ to: N8, subject: expect.stringContaining("register code") });
    const res = await store.call("POST", "/api/pos/signout", undefined, jar);
    expect(res.headers!["Set-Cookie"]).toMatch(
      /^bbg_pos=; Path=\/api\/pos; HttpOnly; SameSite=Strict; Max-Age=0; Secure$/,
    );
    expect((await call(store, jar, "me")).status).toBe(401);
  });

  it("refuses a wrong code, and other sites' cookies", async () => {
    const store = register();
    await store.call("POST", "/api/pos/code", { email: N8 });
    expect((await store.call("POST", "/api/pos/session", { email: N8, code: "000000" })).status).toBe(401);
    expect((await call(store, {}, "me")).body).toEqual({ error: "Sign in to use the register." });
    const staff = await signInStaff(store);
    expect((await call(store, { bbg_pos: staff.bbg_staff }, "me")).status).toBe(401);
  });

  it("ends the session when the staff member is made inactive", async () => {
    const store = register();
    const owner = await signInOwner(store);
    const added = (
      await call(store, owner, "addStaff", { name: "Casey", email: "casey@example.com", role: "cashier" })
    ).body as { output: { id: string } };
    const casey = await signInPos(store, "casey@example.com");
    expect((await call(store, casey, "me")).status).toBe(200);
    await call(store, owner, "updateStaff", {
      id: added.output.id,
      name: "Casey",
      email: "casey@example.com",
      role: "cashier",
      active: false,
    });
    expect((await call(store, casey, "me")).status).toBe(401);
  });
});

describe("register calls", () => {
  it("knows who is signed in, from the session", async () => {
    const store = register();
    const jar = await signInPos(store);
    const me = (await call(store, jar, "me")).body as {
      output: { staff: { name: string; role: string }; business: { name: string } };
    };
    expect(me.output.staff).toMatchObject({ name: "N8", role: "owner" });
    expect(me.output.business.name).toBe("Bearded Board Games");
  });

  it("checks the role, and answers with the sentence to show", async () => {
    const store = register();
    const owner = await signInOwner(store);
    await call(store, owner, "addStaff", { name: "Robin", email: "robin@example.com", role: "cashier" });
    const robin = await signInPos(store, "robin@example.com");
    const res = await call(store, robin, "updateSettings", {});
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: "forbidden", error: expect.any(String) });
    const bad = await call(store, owner, "addStaff", { name: "", email: "x@example.com", role: "cashier" });
    expect(bad).toMatchObject({
      status: 400,
      body: { code: "invalid", fields: { name: "Name is required." } },
    });
  });

  it("only calls the register's own handlers", async () => {
    const store = register();
    const jar = await signInOwner(store);
    for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__", "me/../x"])
      expect((await call(store, jar, name)).status).toBe(404);
    expect((await store.call("GET", "/api/pos/call/me", undefined, jar)).status).toBe(405);
  });

  it("is off when the register isn't hosted here", async () => {
    const store = makeStore(pg as unknown as Database);
    expect((await store.call("POST", "/api/pos/code", { email: N8 })).status).toBe(404);
  });

  it("shelves the online store's items at 100 each in its colors, and a cash sale takes one off", async () => {
    const store = register();
    const jar = await signInOwner(store);
    type Row = { id: string; onHand: number; name: string; sku: string; active: boolean };
    const products = ((await call(store, jar, "listProducts", {})).body as { output: Row[] }).output;
    const shelf = storeItems(loadSnapshot());
    expect(shelf.map((p) => p.name)).toContain("Fences");
    expect(products.map((p) => p.name).sort()).toEqual(shelf.map((p) => p.name).sort());
    for (const p of products) expect(p.onHand).toBe(100);
    // The (DEMO) samples are archived, not deleted.
    const all = (
      (await call(store, jar, "listProducts", { includeArchived: true })).body as { output: Row[] }
    ).output;
    const samples = all.filter((p) => p.name.includes("(DEMO)"));
    expect(samples.length).toBeGreaterThan(0);
    for (const p of samples) expect(p.active).toBe(false);
    const me = (
      (await call(store, jar, "me")).body as { output: { business: { brandColor: string; logo: string } } }
    ).output;
    expect(me.business.brandColor).toBe("#14614f");
    expect(me.business.logo).toMatch(/^data:image\/webp;base64,/);
    const game = products[0]!;
    const sale = (
      (
        await call(store, jar, "startCheckout", {
          customerId: null,
          lines: [{ key: "a", productId: game.id, qty: 1 }],
          discounts: [],
        })
      ).body as { output: CheckoutResult }
    ).output;
    const paid = (
      (
        await call(store, jar, "payCash", {
          saleId: sale.saleId,
          amountCents: sale.totalCents,
          tenderedCents: sale.totalCents,
        })
      ).body as { output: PaymentResult }
    ).output;
    expect(paid).toMatchObject({ paid: true, changeCents: 0 });
    const after = (
      (await call(store, jar, "getProduct", { id: game.id })).body as {
        output: { product: { onHand: number } };
      }
    ).output;
    expect(after.product.onHand).toBe(99);
  });

  it("keeps each business to its own rows", async () => {
    const a = register();
    const b = register(BIZ_B);
    const jarB = await signInPos(b, "owner@b.example");
    expect((await call(b, jarB, "me")).status).toBe(200);
    // A's owner has no staff row in B, and B's session means nothing in A.
    expect((await b.call("POST", "/api/pos/code", { email: N8 })).body).toEqual({ sent: true });
    expect((await call(a, jarB, "me")).status).toBe(401);
    await withBusiness(pg as unknown as Database, BIZ_B, async (sql) => {
      const { rows } = await sql.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM staff WHERE lower(email) = $1",
        [N8],
      );
      expect(rows[0]!.n).toBe(0);
    });
  });
});

describe("the store's setup", () => {
  it("reads the owners and the sample stock from the Lambda's settings", () => {
    expect(storeSetup(ENV, BIZ_A)).toMatchObject({
      owners: [
        { name: "N8", email: N8 },
        { name: "Adam", email: "adam@beardedboardgames.com" },
      ],
      demo: { openingStock: 100 },
      timezone: "America/Chicago",
    });
    expect(storeSetup({ POS_OWNERS: "N8 <n8@x.example>" }, BIZ_A).demo).toBe(false);
    expect(() => storeSetup({}, BIZ_A)).toThrow(/POS_OWNERS/);
  });
});

describe("website orders", () => {
  const LOCKED_OUT = "NJ65T37BVFHTAAFBCEXI7KNX";
  const JIBE = "XJ66RLVQ23F4GJJNWQLBNYLH";

  async function onHand(name: string): Promise<number> {
    const { rows } = await pg.query<{ on_hand: number }>(
      `SELECT l.on_hand FROM products p JOIN inventory_levels l ON l.product_id = p.id
       WHERE p.business_id = $1 AND p.name = $2`,
      [BIZ_A, name],
    );
    return rows[0]!.on_hand;
  }

  async function buy(store: TestStore, productId: string, qty: number): Promise<string> {
    const { orderId } = (await store.call("POST", "/api/checkout", { lines: [{ productId, qty }] })).body as {
      orderId: string;
    };
    expect((await store.call("POST", `/api/checkout-preview/${orderId}/pay`, {})).status).toBe(200);
    return orderId;
  }

  it("takes a paid website order off the register's shelf, once, with the order in its history", async () => {
    const store = register();
    const before = await onHand("Locked Out");
    const orderId = await buy(store, LOCKED_OUT, 1);
    expect(await onHand("Locked Out")).toBe(before - 1);
    // Paying the same order again changes nothing.
    await store.call("POST", `/api/checkout-preview/${orderId}/pay`, {});
    expect(await onHand("Locked Out")).toBe(before - 1);

    const jar = await signInOwner(store);
    const product = (
      (await call(store, jar, "listProducts", {})).body as { output: { id: string; name: string }[] }
    ).output.find((p) => p.name === "Locked Out")!;
    const moves = (
      (await call(store, jar, "getProduct", { id: product.id })).body as {
        output: { moves: { reason: string; qtyChange: number; note: string | null }[] };
      }
    ).output.moves;
    expect(moves[0]).toMatchObject({
      reason: "sale",
      qtyChange: -1,
      note: `Website order #${orderId.slice(0, 8).toUpperCase()}`,
    });
  });

  it("copies a paid order's lines for royalties, once, with the order's price", async () => {
    const store = register();
    const orderId = await buy(store, LOCKED_OUT, 2);
    await store.call("POST", `/api/checkout-preview/${orderId}/pay`, {});
    const lines = async () =>
      (
        await pg.query<{ qty: number; line_total_cents: number; name: string }>(
          `SELECT w.qty, w.line_total_cents, p.name FROM web_sale_lines w JOIN products p ON p.id = w.product_id
           WHERE w.order_id = $1`,
          [orderId],
        )
      ).rows;
    const order = (
      await pg.query<{ subtotal_cents: number }>("SELECT subtotal_cents FROM store_orders WHERE id = $1", [
        orderId,
      ])
    ).rows[0]!;
    expect(await lines()).toEqual([{ qty: 2, line_total_cents: order.subtotal_cents, name: "Locked Out" }]);

    // An order paid before this was added is copied at the next cold start, once.
    await pg.query("DELETE FROM web_sale_lines WHERE order_id = $1", [orderId]);
    const catchUp = () => withBusiness(pg as unknown as Database, BIZ_A, catchUpRegisterStock);
    await catchUp();
    await catchUp();
    expect(await lines()).toHaveLength(1);
  });

  it("catches up a paid order that never came off the shelf, once", async () => {
    const store = register();
    const before = await onHand("Locked Out");
    const orderId = await buy(store, LOCKED_OUT, 3);
    // As if the order was paid while the register was off: its moves were never written.
    await pg.query("DELETE FROM inventory_moves WHERE ref_id = $1", [orderId]);
    await pg.query(
      `UPDATE inventory_levels SET on_hand = $2
       WHERE product_id = (SELECT id FROM products WHERE business_id = $1 AND name = 'Locked Out')`,
      [BIZ_A, before],
    );
    const catchUp = () => withBusiness(pg as unknown as Database, BIZ_A, catchUpRegisterStock);
    expect(await catchUp()).toBeGreaterThanOrEqual(1);
    expect(await onHand("Locked Out")).toBe(before - 3);
    expect(await catchUp()).toBe(0); // the next cold start changes nothing
    expect(await onHand("Locked Out")).toBe(before - 3);
  });

  it("still takes the order when the register has no product by that name", async () => {
    await pg.query("UPDATE products SET name = 'Jibe' WHERE business_id = $1 AND name = 'Jibe Card Game'", [
      BIZ_A,
    ]);
    const before = await onHand("Jibe");
    await buy(register(), JIBE, 2);
    expect(await onHand("Jibe")).toBe(before);
  });
});

describe("PIN sign-in", () => {
  const cookieOf = (res: { headers?: Record<string, string> }, name: string) =>
    new RegExp(`${name}=([^;]*)`).exec(res.headers!["Set-Cookie"]!)![1]!;

  /** An owner signs in by email, sets up the tablet, and adds a cashier with a PIN. */
  async function setUpCounter(store: TestStore) {
    const owner = await signInOwner(store);
    const setup = await store.call("POST", "/api/pos/tablet/setup", { name: "Front counter" }, owner);
    expect(setup.status).toBe(200);
    expect(setup.headers!["Set-Cookie"]).toMatch(
      /^bbg_pos_tablet=[^;]+; Path=\/api; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/,
    );
    const tablet = { bbg_pos_tablet: cookieOf(setup, "bbg_pos_tablet") };
    const email = `cashier${++n}@bearded.example`;
    const added = (await call(store, owner, "addStaff", { name: `Cashier ${n}`, email, role: "cashier" }))
      .body as { output: { id: string } };
    const cashierId = added.output.id;
    expect(
      (await store.call("POST", "/api/pos/pin", { staffId: cashierId, pin: "2580" }, owner)).status,
    ).toBe(200);
    return { owner, tablet, cashierId };
  }

  const pinIn = (store: TestStore, jar: Record<string, string>, staffId: string, pin: string) =>
    store.call("POST", "/api/pos/pin-session", { staffId, pin }, jar);

  it("lists who has a PIN on a set-up tablet, and signs them in", async () => {
    const store = register();
    const { tablet, cashierId } = await setUpCounter(store);
    const info = (await store.call("POST", "/api/pos/tablet", {}, tablet)).body as {
      tablet: { name: string };
      staff: { id: string; name: string }[];
    };
    expect(info.tablet.name).toBe("Front counter");
    expect(info.staff.map((s) => s.id)).toContain(cashierId);
    const res = await pinIn(store, tablet, cashierId, "2580");
    expect(res.status).toBe(200);
    const jar = { bbg_pos: cookieOf(res, "bbg_pos") };
    const me = (await call(store, jar, "me")).body as { output: { staff: { role: string } } };
    expect(me.output.staff.role).toBe("cashier");
  });

  it("shows no names and takes no PINs without a set-up tablet", async () => {
    const store = register();
    const { cashierId } = await setUpCounter(store);
    expect((await store.call("POST", "/api/pos/tablet", {})).body).toEqual({ tablet: null, staff: [] });
    expect((await pinIn(store, {}, cashierId, "2580")).status).toBe(401);
    expect((await pinIn(store, { bbg_pos_tablet: "made-up" }, cashierId, "2580")).status).toBe(401);
  });

  it("locks a PIN after five wrong tries, and a new PIN unlocks it", async () => {
    const store = register();
    const { owner, tablet, cashierId } = await setUpCounter(store);
    for (let i = 4; i >= 1; i--) {
      const res = await pinIn(store, tablet, cashierId, "1357");
      expect(res).toMatchObject({ status: 401, body: { error: expect.stringContaining(`${i} tr`) } });
    }
    const locked = await pinIn(store, tablet, cashierId, "1357");
    expect(locked).toMatchObject({ status: 429, body: { error: expect.stringContaining("15 minutes") } });
    // Even the right PIN waits out the lock.
    expect((await pinIn(store, tablet, cashierId, "2580")).status).toBe(429);
    await store.call("POST", "/api/pos/pin", { staffId: cashierId, pin: "8642" }, owner);
    expect((await pinIn(store, tablet, cashierId, "8642")).status).toBe(200);
  });

  it("refuses easy PINs, and lets only the right people set them", async () => {
    const store = register();
    const { owner, tablet, cashierId } = await setUpCounter(store);
    expect(
      (await store.call("POST", "/api/pos/pin", { staffId: cashierId, pin: "1234" }, owner)).status,
    ).toBe(400);
    const cashier = { bbg_pos: cookieOf(await pinIn(store, tablet, cashierId, "2580"), "bbg_pos") };
    // A cashier changes their own PIN, but nobody else's, and can't set up tablets.
    expect((await store.call("POST", "/api/pos/pin", { pin: "9147" }, cashier)).status).toBe(200);
    const meOwner = (await call(store, owner, "me")).body as { output: { staff: { id: string } } };
    expect(
      (await store.call("POST", "/api/pos/pin", { staffId: meOwner.output.staff.id, pin: "9147" }, cashier))
        .status,
    ).toBe(403);
    expect((await store.call("POST", "/api/pos/tablet/setup", {}, cashier)).status).toBe(403);
    expect((await store.call("POST", "/api/pos/tablets", {}, cashier)).status).toBe(403);
    expect((await store.call("POST", "/api/pos/pins", {}, cashier)).body).toEqual({ staffIds: [cashierId] });
    expect((await pinIn(store, tablet, cashierId, "9147")).status).toBe(200);
  });

  it("keeps the PIN hash out of reach and salted", async () => {
    const store = register();
    const { cashierId } = await setUpCounter(store);
    const { rows } = await pg.query<{ pin_hash: string }>(
      "SELECT pin_hash FROM staff_pins WHERE staff_id = $1",
      [cashierId],
    );
    expect(rows[0]!.pin_hash).toMatch(/^scrypt\$[\w-]+\$[\w-]+$/);
    expect(rows[0]!.pin_hash).not.toContain("2580");
  });

  it("stops PINs for someone made inactive", async () => {
    const store = register();
    const { owner, tablet, cashierId } = await setUpCounter(store);
    const jar = { bbg_pos: cookieOf(await pinIn(store, tablet, cashierId, "2580"), "bbg_pos") };
    const staff = (await call(store, owner, "listStaff")).body as {
      output: { id: string; name: string; email: string }[];
    };
    const me = staff.output.find((s) => s.id === cashierId)!;
    await call(store, owner, "updateStaff", { ...me, role: "cashier", active: false });
    expect((await call(store, jar, "me")).status).toBe(401);
    expect((await pinIn(store, tablet, cashierId, "2580")).status).toBe(401);
    const info = (await store.call("POST", "/api/pos/tablet", {}, tablet)).body as {
      staff: { id: string }[];
    };
    expect(info.staff.map((s) => s.id)).not.toContain(cashierId);
  });

  it("removing a tablet signs out whoever is on it and ends its PINs", async () => {
    const store = register();
    const { owner, tablet, cashierId } = await setUpCounter(store);
    const jar = { bbg_pos: cookieOf(await pinIn(store, tablet, cashierId, "2580"), "bbg_pos") };
    const list = (await store.call("POST", "/api/pos/tablets", {}, { ...owner, ...tablet })).body as {
      id: string;
      name: string;
      thisTablet: boolean;
    }[];
    const here = list.find((t) => t.thisTablet)!;
    expect(here.name).toBe("Front counter");
    const res = await store.call("POST", "/api/pos/tablet/remove", { id: here.id }, { ...owner, ...tablet });
    expect(res.headers!["Set-Cookie"]).toMatch(/^bbg_pos_tablet=; .*Max-Age=0/);
    expect((await call(store, jar, "me")).status).toBe(401);
    expect((await pinIn(store, tablet, cashierId, "2580")).status).toBe(401);
    // The owner's email session didn't come from the tablet, so it stays.
    expect((await call(store, owner, "me")).status).toBe(200);
  });

  it("keeps each business's tablets and PINs to itself", async () => {
    const a = register();
    const { tablet, cashierId } = await setUpCounter(a);
    const b = register(BIZ_B);
    expect((await b.call("POST", "/api/pos/tablet", {}, tablet)).body).toEqual({ tablet: null, staff: [] });
    expect((await pinIn(b, tablet, cashierId, "2580")).status).toBe(401);
    const ownerB = await signInPos(b, "owner@b.example");
    expect((await b.call("POST", "/api/pos/pin", { staffId: cashierId, pin: "9147" }, ownerB)).status).toBe(
      404,
    );
  });
});

describe("digits at Behind the Beard", () => {
  const cookieOf = (res: { headers?: Record<string, string> }, name: string) =>
    new RegExp(`${name}=([^;]*)`).exec(res.headers!["Set-Cookie"]!)![1]!;
  const device = async (store: TestStore, jar: Record<string, string> = {}) =>
    (await store.call("GET", "/api/staff/device", undefined, jar)).body as StaffDevice;

  it("sets a device up after one email code, then digits open both places on it and nowhere else", async () => {
    const store = register();
    const email = "adam@beardedboardgames.com";
    await pg.query("DELETE FROM staff WHERE lower(email) = $1", [email]);
    const { rows } = await pg.query<{ id: string }>(
      "INSERT INTO staff (business_id, name, email, role) VALUES ($1, 'Adam B', $2, 'owner') RETURNING id",
      [BIZ_A, email],
    );
    const adam = rows[0]!.id;
    const byEmail = await signInStaff(store, email);
    expect(await device(store, byEmail)).toEqual({ device: null, staff: [], hasPin: false, canSetUp: true });
    // Needs a PIN, and a sensible one; a stranger can't.
    expect((await store.call("POST", "/api/staff/device/setup", {}, byEmail)).status).toBe(400);
    expect((await store.call("POST", "/api/staff/device/setup", { pin: "1111" }, byEmail)).status).toBe(400);
    expect((await store.call("POST", "/api/staff/device/setup", { pin: "2580" })).status).toBe(401);
    const setup = await store.call(
      "POST",
      "/api/staff/device/setup",
      { pin: "2580", name: "iPhone" },
      byEmail,
    );
    expect(setup.status).toBe(200);
    const phone = { bbg_pos_tablet: cookieOf(setup, "bbg_pos_tablet") };

    expect((await device(store, phone)).staff).toContainEqual({ id: adam, name: "Adam B" });
    expect((await device(store)).staff).toEqual([]);
    const right = { staffId: adam, pin: "2580" };
    expect((await store.call("POST", "/api/staff/pin-session", right)).status).toBe(401);
    const beard = await store.call("POST", "/api/staff/pin-session", right, phone);
    expect(beard.body).toEqual({ email });
    const jar = { bbg_staff: cookieOf(beard, "bbg_staff") };
    expect((await store.call("GET", "/api/staff/me", undefined, jar)).status).toBe(200);
    expect((await store.call("POST", "/api/pos/pin-session", right, phone)).status).toBe(200);

    // Losing the phone: removing it ends its Behind the Beard session too.
    await pg.query("DELETE FROM pos_tablets WHERE token_hash = $1", [sha256(phone.bbg_pos_tablet)]);
    expect((await store.call("GET", "/api/staff/me", undefined, jar)).status).toBe(401);
    expect((await store.call("POST", "/api/staff/pin-session", right, phone)).status).toBe(401);
  });

  it("shares the register's lockout, and refuses staff who aren't on the Beard team", async () => {
    const store = register();
    const owner = await signInOwner(store);
    const setup = await store.call("POST", "/api/pos/tablet/setup", {}, owner);
    const tablet = { bbg_pos_tablet: cookieOf(setup, "bbg_pos_tablet") };
    const added = (
      await call(store, owner, "addStaff", { name: "Not Team", email: "nt@else.example", role: "cashier" })
    ).body as { output: { id: string } };
    const staffId = added.output.id;
    await store.call("POST", "/api/pos/pin", { staffId, pin: "2580" }, owner);
    expect(
      (await store.call("POST", "/api/staff/pin-session", { staffId, pin: "2580" }, tablet)).status,
    ).toBe(403);
    for (let i = 0; i < 5; i++)
      await store.call("POST", "/api/staff/pin-session", { staffId, pin: "1357" }, tablet);
    expect((await store.call("POST", "/api/pos/pin-session", { staffId, pin: "2580" }, tablet)).status).toBe(
      429,
    );
  });
});
