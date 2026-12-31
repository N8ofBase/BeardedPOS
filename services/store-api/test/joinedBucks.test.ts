// One Beard Buddy balance across the website and the counter, when the register shares the store's
// database: shoppers are joined to register customers by email, their website Bucks move over once,
// and sales rung only in the Square app earn by phone or email.
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createDb, ensureStore, migrate as migrateRegister, PGLITE_OPTIONS } from "@bearded/db";
import type { CustomerBucks } from "@bearded/api";
import type { Account, OrderView, StaffBuddy } from "@bearded/store-core";
import { migrate as migrateStore, withBusiness, type Database } from "../src/db.ts";
import { joinAllBuddies } from "../src/loyalty.ts";
import { closeStaleCheckouts } from "../src/checkouts.ts";
import { SnapshotStore } from "../src/square/snapshot.ts";
import { settleSquareAppRefund, settleWebRefund } from "../src/webRefunds.ts";
import { storeSetup } from "../src/register-postgres.ts";
import { creditSquareAppSale } from "../src/squareAppBucks.ts";
import { loadSnapshot } from "../src/square/snapshot.ts";
import type { SquareAppSale } from "../src/square/types.ts";
import { BIZ_A, BIZ_B, makeStore, signInStaff, type TestStore } from "./helpers.ts";

const RANCH = "CODAYIOIDBKGQPILID7GDBIT"; // $25
const ENV = { POS_OWNERS: "N8 <n8gr8@prismcortex.net>" };

let pg: PGlite;
let db: Database;
let n = 0;
const email = () => `joined${++n}@example.com`;

beforeAll(async () => {
  pg = new PGlite(PGLITE_OPTIONS);
  await migrateRegister(pg);
  db = pg as unknown as Database;
  await migrateStore(db);
  await ensureStore(createDb(pg), storeSetup(ENV, BIZ_A, loadSnapshot()));
  await ensureStore(createDb(pg), {
    ...storeSetup({ POS_OWNERS: "Other <owner@b.example>" }, BIZ_B),
    slug: "other",
  });
});

function store(businessId = BIZ_A): TestStore {
  const s = makeStore(db, { businessId });
  s.ctx.pos = createDb(pg);
  return s;
}

async function signInBuddy(s: TestStore, address = email()) {
  const code = (await s.call("POST", "/api/account/code", { email: address })).body as { devCode: string };
  const res = await s.call("POST", "/api/account/session", { email: address, code: code.devCode });
  expect(res.status).toBe(200);
  return { bbg_buddy: /bbg_buddy=([^;]+)/.exec(res.headers!["Set-Cookie"]!)![1]! };
}

let owners = 0;
async function signInOwner(s: TestStore) {
  const address = `joined-owner${++owners}@bearded.example`;
  await pg.query("INSERT INTO staff (business_id, name, email, role) VALUES ($1, $2, $3, 'owner')", [
    s.ctx.config.businessId,
    `Owner ${owners}`,
    address,
  ]);
  const sent = (await s.call("POST", "/api/pos/code", { email: address })).body as { devCode: string };
  const res = await s.call("POST", "/api/pos/session", { email: address, code: sent.devCode });
  return { bbg_pos: /bbg_pos=([^;]+)/.exec(res.headers!["Set-Cookie"]!)![1]! };
}

async function pos<T>(s: TestStore, jar: Record<string, string>, name: string, input: unknown): Promise<T> {
  const res = await s.call("POST", `/api/pos/call/${name}`, { input }, jar);
  expect(res.status).toBe(200);
  return (res.body as { output: T }).output;
}

async function registerCustomer(address: string, businessId = BIZ_A) {
  const { rows } = await pg.query<{ id: string; name: string; birthday: string | null }>(
    "SELECT id, name, birthday FROM customers WHERE business_id = $1 AND lower(email) = $2",
    [businessId, address],
  );
  return rows[0];
}

/** A customer added at the counter. */
async function addCustomer(c: { name: string; phone?: string; email?: string; birthday?: string }) {
  const { rows } = await pg.query<{ id: string }>(
    "INSERT INTO customers (business_id, name, phone, email, birthday) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [BIZ_A, c.name, c.phone ?? null, c.email ?? null, c.birthday ?? null],
  );
  return rows[0]!;
}

const account = async (s: TestStore, jar: Record<string, string>) =>
  (await s.call("GET", "/api/account", undefined, jar)).body as Account;

describe("one Beard Buddy balance", () => {
  it("makes a register customer for a new website Buddy, with the welcome gift on the register's ledger", async () => {
    const s = store();
    const address = email();
    const jar = await signInBuddy(s, address);
    expect((await account(s, jar)).balance).toBe(200);

    const customer = (await registerCustomer(address))!;
    expect(customer.name).toBe(address);
    const owner = await signInOwner(s);
    const bucks = await pos<CustomerBucks>(s, owner, "customerBucks", { customerId: customer.id });
    expect(bucks.balance).toBe(200);
    expect(bucks.history).toMatchObject([{ kind: "welcome", bucks: 200, note: "On the website" }]);

    // A name and birthday given online fill in the register's customer.
    await s.call("POST", "/api/account", { name: "Pat Buddy", birthday: "1990-03-04" }, jar);
    expect(await registerCustomer(address)).toMatchObject({ name: "Pat Buddy", birthday: "1990-03-04" });
  });

  it("gives the welcome gift once: added at the register, then signing in online adds nothing more", async () => {
    const s = store();
    const address = email();
    const owner = await signInOwner(s);
    const added = await pos<{ id: string; welcomeBucks: number }>(s, owner, "saveCustomer", {
      customer: {
        name: "Robin Counter",
        phone: "",
        email: address,
        street: "",
        city: "",
        state: "",
        zip: "",
        birthday: "",
        smsOptIn: false,
        notes: "",
      },
    });
    expect(added.welcomeBucks).toBe(200);

    const jar = await signInBuddy(s, address);
    expect((await account(s, jar)).balance).toBe(200);
    const bucks = await pos<CustomerBucks>(s, owner, "customerBucks", { customerId: added.id });
    expect(bucks.balance).toBe(200);
    expect(bucks.history).toMatchObject([{ kind: "welcome", bucks: 200, note: "Added at the register" }]);
  });

  it("shares Bucks both ways: the counter's show online, and a website order shows at the counter", async () => {
    const s = store();
    const address = email();
    const jar = await signInBuddy(s, address);
    const customer = (await registerCustomer(address))!;
    const owner = await signInOwner(s);
    await pos(s, owner, "adjustBucks", {
      customerId: customer.id,
      bucks: 250,
      note: "Bought at the counter",
    });

    const online = await account(s, jar);
    expect(online.balance).toBe(450);
    expect(online.history[0]).toMatchObject({ kind: "adjust", bucks: 250 });

    // Two rewards online ($10 off a $50 order) come out of the same balance the counter sees.
    const res = await s.call(
      "POST",
      "/api/checkout",
      { lines: [{ productId: RANCH, qty: 2 }], rewards: 2 },
      jar,
    );
    expect(res.status).toBe(200);
    const { orderId } = res.body as { orderId: string };
    expect((await account(s, jar)).balance).toBe(50); // held while the order is open
    const paid = (await s.call("POST", `/api/checkout-preview/${orderId}/pay`, {})).body as OrderView;
    expect(paid.status).toBe("paid");

    const counter = await pos<CustomerBucks>(s, owner, "customerBucks", { customerId: customer.id });
    expect(counter.balance).toBe(450 - 400 + 40);
    const note = `Website order #${orderId.slice(0, 8).toUpperCase()}`;
    expect(counter.history.filter((e) => e.note === note).map((e) => [e.kind, e.bucks])).toEqual(
      expect.arrayContaining([
        ["redeem", -400],
        ["earn", 40],
      ]),
    );
    expect((await account(s, jar)).balance).toBe(90);
    const status = (await s.call("GET", `/api/orders/${orderId}`, undefined, jar)).body as {
      bucks?: { earned: number; used: number };
    };
    expect(status.bucks).toMatchObject({ earned: 40, used: 400 });
  });

  it("joins a Buddy from before to the counter customer with the same email, adding both balances once", async () => {
    const s = store();
    const address = email();
    // A counter customer with 70 Bucks, and a website Buddy (same email, different case) with 130,
    // both from before the two were joined.
    const owner = await signInOwner(s);
    const counter = await addCustomer({ name: "Sam Counter", email: address.toUpperCase() });
    await pos(s, owner, "adjustBucks", { customerId: counter.id, bucks: 70, note: "Counter Bucks" });
    await withBusiness(db, BIZ_A, async (sql) => {
      const { rows } = await sql.query<{ id: string }>(
        "INSERT INTO store_customers (business_id, email) VALUES ($1, $2) RETURNING id",
        [BIZ_A, address],
      );
      await sql.query(
        `INSERT INTO store_loyalty_ledger (business_id, customer_id, kind, bucks) VALUES
           ($1, $2, 'welcome', 100), ($1, $2, 'adjust', 30)`,
        [BIZ_A, rows[0]!.id],
      );
    });

    const join = () => withBusiness(db, BIZ_A, joinAllBuddies);
    expect(await join()).toBeGreaterThanOrEqual(1);
    expect(await join()).toBe(0);
    const bucks = await pos<CustomerBucks>(s, owner, "customerBucks", { customerId: counter.id });
    expect(bucks.balance).toBe(200);
    expect(bucks.history.map((e) => e.kind).sort()).toEqual(["adjust", "adjust", "welcome"]);

    // Signing in later neither copies again nor gives a second welcome gift.
    const jar = await signInBuddy(s, address);
    expect((await account(s, jar)).balance).toBe(200);
    expect((await pos<CustomerBucks>(s, owner, "customerBucks", { customerId: counter.id })).balance).toBe(
      200,
    );
    expect((await registerCustomer(address))!.name).toBe("Sam Counter");

    const staff = await signInStaff(s);
    const buddies = (await s.call("GET", "/api/staff/buddies", undefined, staff)).body as StaffBuddy[];
    expect(buddies.find((b) => b.email === address)?.balance).toBe(200);
  });

  it("keeps each business's Buddies to its own customers", async () => {
    const address = email();
    await signInBuddy(store(BIZ_B), address);
    expect(await registerCustomer(address, BIZ_B)).toBeDefined();
    expect(await registerCustomer(address, BIZ_A)).toBeUndefined();
  });
});

describe("Square app sales", () => {
  let n = 0;
  const sale = (over: Partial<SquareAppSale> = {}): SquareAppSale => ({
    orderId: `SQ-ORDER-${++n}`,
    paymentIds: [`SQ-PAY-${n}`],
    notes: [],
    netCents: 4_250,
    customer: null,
    ...over,
  });
  const credit = (s: SquareAppSale, today = "2026-11-22") =>
    withBusiness(db, BIZ_A, (sql) => creditSquareAppSale(sql, BIZ_A, s, today));
  const balance = async (id: string) =>
    (
      await withBusiness(db, BIZ_A, (sql) =>
        sql.query<{ n: number }>(
          "SELECT coalesce(sum(bucks), 0)::int AS n FROM loyalty_ledger WHERE customer_id = $1",
          [id],
        ),
      )
    ).rows[0]!.n;

  const counterCustomer = (over: { phone?: string; email?: string; birthday?: string } = {}) =>
    addCustomer({ name: "Square Shopper", ...over });

  it("earns Bucks once for the customer matched by phone, with the birthday gift when due", async () => {
    const c = await counterCustomer({ phone: "3145550111", birthday: "1988-11-02" });
    const s = sale({ customer: { phone: "+1 314-555-0111", email: null } });
    expect(await credit(s)).toBe("credited");
    expect(await credit(s)).toBe("already");
    expect(await balance(c.id)).toBe(42 + 100);
  });

  it("matches by email when the phone doesn't match", async () => {
    const address = email();
    const c = await counterCustomer({ email: address });
    expect(await credit(sale({ customer: { phone: "6365550199", email: address.toUpperCase() } }))).toBe(
      "credited",
    );
    expect(await balance(c.id)).toBe(42);
  });

  it("leaves register sales, sales with no customer and strangers alone", async () => {
    const address = email();
    const c = await counterCustomer({ email: address });
    const customer = { phone: null, email: address };
    expect(await credit(sale({ customer, notes: ["Receipt #12"] }))).toBe("register_sale");
    expect(await credit(sale())).toBe("no_customer");
    expect(await credit(sale({ customer: { phone: null, email: "nobody@example.com" } }))).toBe("no_match");
    expect(await balance(c.id)).toBe(0);
  });
});

/** The $25 game on the register's shelf (this register starts empty), costing $9. */
async function shelfRanch(): Promise<string> {
  const name = loadSnapshot().items.find((i) => i.variationId === RANCH)!.name;
  const { rows } = await pg.query<{ id: string }>(
    `WITH was AS (SELECT id FROM products WHERE business_id = $1 AND sku = 'RANCH-T'),
          made AS (INSERT INTO products (business_id, name, sku, price_cents, cost_cents)
                   SELECT $1, $2, 'RANCH-T', 2500, 900 WHERE NOT EXISTS (SELECT 1 FROM was) RETURNING id)
     SELECT id FROM was UNION ALL SELECT id FROM made`,
    [BIZ_A, name],
  );
  return rows[0]!.id;
}

describe("Bucks are spent once", () => {
  /** A Square with real payment links: a deleted one can't be paid. */
  function linkSquare() {
    const deleted: string[] = [];
    const paid = new Set<string>();
    let links = 0;
    let down = false;
    const square = Object.assign(new SnapshotStore(), {
      mode: "sandbox" as const,
      createPaymentLink: async () => {
        links++;
        return { url: "https://pay", squareOrderId: `SQL${n}-${links}`, paymentLinkId: `PL${links}` };
      },
      orderPaid: async (id: string) => paid.has(id),
      deletePaymentLink: async (id: string) => {
        if (down) throw new Error("down");
        deleted.push(id);
      },
    });
    return { square, deleted, paid, setDown: (v: boolean) => (down = v) };
  }
  const age = (id: string) =>
    pg.query("UPDATE store_orders SET created_at = now() - interval '25 hours' WHERE id = $1", [id]);
  const statusOf = async (id: string) =>
    (await pg.query<{ status: string }>("SELECT status FROM store_orders WHERE id = $1", [id])).rows[0]!
      .status;
  const start = async (s: TestStore, jar: Record<string, string>) => {
    const r = await s.call(
      "POST",
      "/api/checkout",
      { lines: [{ productId: RANCH, qty: 1 }], rewards: 1 },
      jar,
    );
    return { status: r.status, id: (r.body as { orderId: string }).orderId };
  };

  it("switches an old payment page off before its Bucks come back", async () => {
    const jar = await signInBuddy(store());
    const f = linkSquare();
    const s = store();
    s.ctx.square = f.square;
    const old = await start(s, jar);
    await age(old.id);
    // Square can't be reached: the page may still work, so the Bucks stay held.
    f.setDown(true);
    expect((await start(s, jar)).status).toBe(409);
    expect(await statusOf(old.id)).toBe("open");
    f.setDown(false);
    expect((await start(s, jar)).status).toBe(200);
    expect(f.deleted).toEqual(["PL1"]);
    expect(await statusOf(old.id)).toBe("cancelled");
  });

  it("counts an old checkout that was paid after all", async () => {
    const jar = await signInBuddy(store());
    const f = linkSquare();
    const s = store();
    s.ctx.square = f.square;
    const old = await start(s, jar);
    const { rows } = await pg.query<{ q: string }>(
      "SELECT square_order_id AS q FROM store_orders WHERE id = $1",
      [old.id],
    );
    f.paid.add(rows[0]!.q);
    await age(old.id);
    await closeStaleCheckouts(s.ctx);
    expect(await statusOf(old.id)).toBe("paid");
    expect(f.deleted).toEqual([]);
    expect((await account(s, jar)).balance).toBe(20); // 200 − 200 + 20 earned
  });

  it("keeps the counter from spending Bucks an open website checkout holds", async () => {
    const s = store();
    const address = email();
    const jar = await signInBuddy(s, address);
    const owner = await signInOwner(s);
    await start(s, jar);
    const customer = (await registerCustomer(address))!;
    const bucks = await pos<CustomerBucks>(s, owner, "customerBucks", { customerId: customer.id });
    expect(bucks).toMatchObject({ balance: 0, held: 200 });
    const productId = await shelfRanch();
    const res = await s.call(
      "POST",
      "/api/pos/call/startCheckout",
      {
        input: {
          customerId: customer.id,
          lines: [{ key: "1", productId, qty: 1 }],
          discounts: [],
          rewards: 1,
        },
      },
      owner,
    );
    expect(res).toMatchObject({
      status: 400,
      body: { error: "They have 0 Beard Bucks, not enough for 200." },
    });
  });
});

describe("refunds made in Square", () => {
  const inA = <T>(fn: Parameters<typeof withBusiness<T>>[2]) => withBusiness(db, BIZ_A, fn);
  const lower = async (orderId: string) =>
    (
      await pg.query<{ cents: number; qty: number; cost: number }>(
        `SELECT coalesce(sum(amount_cents), 0)::int AS cents, coalesce(sum(qty), 0)::int AS qty,
                coalesce(sum(cost_cents), 0)::int AS cost FROM web_refund_lines WHERE order_id = $1`,
        [orderId],
      )
    ).rows[0]!;

  it("takes back a website order's Bucks and royalties in step, once, and returns the reward at the end", async () => {
    const s = store();
    await shelfRanch();
    const jar = await signInBuddy(s);
    const r = await s.call(
      "POST",
      "/api/checkout",
      { lines: [{ productId: RANCH, qty: 2 }], rewards: 1 },
      jar,
    );
    const { orderId } = r.body as { orderId: string };
    await s.call("POST", `/api/checkout-preview/${orderId}/pay`, {});
    expect((await account(s, jar)).balance).toBe(45); // $50 − $5
    // Square's total has tax and shipping in it: half of it back is half the games' price.
    const half = { paidCents: 6000, refundedCents: 3000 };
    expect(await inA((sql) => settleWebRefund(sql, orderId, half))).toBe(true);
    expect(await inA((sql) => settleWebRefund(sql, orderId, half))).toBe(false);
    expect((await account(s, jar)).balance).toBe(22);
    expect(await lower(orderId)).toMatchObject({ cents: 2250, qty: 0 });
    const all = { paidCents: 6000, refundedCents: 6000 };
    expect(await inA((sql) => settleWebRefund(sql, orderId, all))).toBe(true);
    expect((await account(s, jar)).balance).toBe(200); // as if it never happened
    expect(await lower(orderId)).toMatchObject({ cents: 4500, qty: 2, cost: 1800 });
  });

  it("takes back Bucks from a refunded Square app sale, once", async () => {
    const address = email();
    const { id } = await addCustomer({ name: "App Refund", email: address });
    const sale: SquareAppSale = {
      orderId: `APPR${n}`,
      paymentIds: [],
      notes: [],
      netCents: 4000,
      customer: { email: address, phone: null },
    };
    await inA((sql) => creditSquareAppSale(sql, BIZ_A, sale, "2026-12-01"));
    const back = { paidCents: 4300, refundedCents: 4300 };
    expect(await inA((sql) => settleSquareAppRefund(sql, BIZ_A, sale, back))).toBe(true);
    expect(await inA((sql) => settleSquareAppRefund(sql, BIZ_A, sale, back))).toBe(false);
    const { rows } = await pg.query<{ b: number }>(
      "SELECT sum(bucks)::int AS b FROM loyalty_ledger WHERE customer_id = $1",
      [id],
    );
    expect(rows[0]!.b).toBe(0);
  });
});
