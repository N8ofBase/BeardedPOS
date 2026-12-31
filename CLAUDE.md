# Bearded POS

Point of sale, inventory, customers and an online store for Bearded Board Games, an independent board game shop, built by PrismCortex so it can host several local businesses (and a second location per business) later.

- This started as a pet store POS. Grooming, online booking, pets and Astro Loyalty were removed; ignore those parts of the spec and prototype.
- Full spec: `docs/SPEC.md` (export of the "Pet Store POS & Grooming System Spec" doc). Read the section for the feature you are working on before writing code.
- Working prototype: `docs/prototype.html`. It is the reference for screens, wording and behavior. Match its flows; do not copy its code structure (it is a single-file demo).
- Current phase plan: `docs/plans/phase-1-foundation.md`. Its approved decisions override the spec where they differ.

## Stack

- Front end: React + TypeScript (Vite), one app with staff routes and, later, public customer routes. PWA for the counter tablet.
- Two run modes, same code:
  - **Demo mode (now):** handlers run in a Web Worker against PGlite (Postgres in the browser, saved to IndexedDB). Role picker instead of sign-in. Static site at `https://bearded-pos-demo.prismcortex.net`.
  - **Hosted mode (Phase 1f, on hold):** API Gateway HTTP API + Lambda (Node.js 24) running the same handlers against RDS Postgres.
- Handlers are plain functions `(ctx, input)` in `services/api/src/handlers`, sharing a data layer in `packages/core`. `ctx` carries business id, staff id and role.
- Database: Postgres (PGlite in demo and tests, RDS in hosted). Migrations live in `packages/db/migrations`. Kysely for queries, no ORM.
- Auth (hosted): Cognito user pool with groups `owner`, `manager`, `cashier` and a `business_id` claim. Customers sign in with a one-time code.
- Payments: Square Terminal API (server-driven, Square Terminal device) at the counter, Square Payment Links (Checkout API) for online orders, Square webhooks into Lambda (verify the signature). Square Reader does not work from a web app; don't use it. Test in the Square Sandbox. Each business connects its own Square account via OAuth.
- Background work: EventBridge Scheduler (reminders), SQS (webhooks).
- Infrastructure: AWS CDK in TypeScript, region `us-east-1`. Stacks: `BeardedDemoSite` (S3 + CloudFront + Route 53 record), later `BeardedPos-dev` and `BeardedPos-prod`. The pet demo repo owns the `DemoSite` stack and `petpos-demo`; never deploy over them from here. Never deploy to `prod` unless asked.
- DNS: the `prismcortex.net` hosted zone already serves the PrismCortex website. Only add records; never change or delete existing ones. Clients will live at `<client>.pos.prismcortex.net`.
- Node 24 LTS locally. npm workspaces, Vitest.

## Rules

- Several businesses share one database: every table has `business_id`, and row-level security limits every query to `current_setting('app.business_id')`. Never query without it set.
- Money is always integer cents. Never use floats for money.
- Never store card numbers or card data. Square holds them; we store Square ids and amounts.
- Phone numbers are stored normalized to 10 digits; format only for display. Customers match on phone, then email.
- Every refund, void, price change and customer delete writes to `audit_log`. A customer-delete entry keeps id, name and counts only, no contact details.
- Destructive actions (delete customer, remove demo data) need a typed "delete" confirmation in the UI.
- Sample data is marked "(DEMO)" in names and has `is_demo = true`; the remove-demo-data action deletes only those rows.
- Secrets never go in code, the browser bundle or the repo. The demo build contains no secrets at all.

## Working style

- One feature per session. Plan first (files, tables, endpoints), wait for approval, then build with tests.
- Write tests for money math, tax, import matching and separation between businesses.
- Keep UI copy plain and specific, as in the prototype.

## Commands

- `npm run dev` — web app in demo mode at http://localhost:5173
- `npm test` — all unit and database tests (Vitest; database tests use in-memory PGlite)
- `npm run lint` / `npm run typecheck` / `npm run format`
- `npm run build:demo` — static demo build in `apps/web/dist`
- `npm run deploy:demo` — build and deploy to https://bearded-pos-demo.prismcortex.net (BeardedDemoSite stack)
- `npm run deploy:store-demo` — the store and register on the Square Sandbox at https://bbg.prismcortex.net (BeardedStoreDemo)
- `npm run deploy:store-live` — the live store on the real Square account (BeardedStore, private database; `docs/hosting-live-store.md`). Real money: deploy only when N8 asks.
- `npm run deploy:domain` — the beardedboardgames.com Route 53 zone (BeardedDomain). Its records are copied from Squarespace in `infra/lib/bbg-dns.ts`; change them there, never in the console. `shopDomainStage` in `infra/cdk.json` moves the domain over in stages (copy, attach, live).

AWS: sign in with `aws sso login --profile prismcortex` (Identity Center user PC_Dev). The AWS CLI takes `--profile prismcortex`. The CDK CLI can't read the `[sso-session]` config, so before `cdk` commands load short-lived credentials into the shell: `aws configure export-credentials --profile prismcortex --format powershell | Invoke-Expression` (never print or save them).

## Layout

- `packages/core` — money, phone, roles and permissions, `Ctx`, `AppError`. No database code.
- `packages/db` — `migrations/*.sql`, `migrate`, Kysely schema types, the PGlite dialect, `withBusiness`, demo seed.
- `services/api` — handlers `(trx, ctx, input)` and the `invoke` registry. Add new handlers to `src/registry.ts`.
- `apps/web` — React app. `src/demo/` runs PGlite in a worker; `src/api/client.ts` is the only way screens reach handlers.
- `infra` — CDK app (`DemoSite` now).
- New tables: a numbered migration with `business_id`, `is_demo`, row-level security enabled and forced, a policy on `current_business_id()`, and an `updated_at` trigger. Add the Kysely type in `schema.ts`. Use `(business_id, id)` foreign keys so rows can't point across businesses. Append-only tables: `REVOKE UPDATE, DELETE … FROM pos_app`.
- Migrations are loaded with `import.meta.glob`, which Vite caches: after adding a migration file, restart `npm run dev`, and delete `node_modules/.vitest-cache` if tests don't see the new table.
- Editing files from Windows PowerShell 5.1: `Get-Content` reads UTF-8 as Windows-1252 and corrupts "·", "—", "…". Use the editor tools, or `[IO.File]::ReadAllText(path, [Text.UTF8Encoding]::new($false))`. `services/api/test/encoding.test.ts` catches it.
- Camera scanning: `barcode-detector` and `zxing-wasm` must be the same build (`apps/web/test/scannerVersions.test.ts` checks it). Upgrade both together.
- Card payments go through `PaymentTerminal` (`services/api/src/payments/terminal.ts`). Demo mode uses `SimulatedTerminal`; never put a Square access token in the browser.
- Prices and totals come only from `priceSale()` in `packages/core/src/sale.ts`. The server reruns it at checkout; never trust totals from the browser.
- Beard Buddy loyalty: the rules (earn, rewards, birthday gift, refunds) are in `packages/core/src/loyalty.ts`; a reward is a ticket discount inside `priceSale()`. Bucks live in the append-only `loyalty_ledger` (balance = sum), written only through `services/api/src/handlers/loyalty.ts` in the same transaction as the sale, void or refund. One balance everywhere: hosted, each website Buddy is joined to the register customer with the same email (`joinBuddy()` in `services/store-api/src/loyalty.ts`, which writes website Bucks to `loyalty_ledger` with `web_order_id`), and sales rung only in the Square app earn through `creditSquareAppSale()` (`square_order_id`, matched by phone then email). On its own database the store keeps `store_loyalty_ledger`.
- Beard Bucks need a $25 ticket (`MIN_REWARD_ORDER_CENTS`), web and counter alike. An open website checkout holds its Bucks until `closeStaleCheckouts()` has switched off its Square page; `webHeld()` keeps the counter off them. Refunds made in Square on website orders and Square app sales are settled in `services/store-api/src/webRefunds.ts`.
- Card refunds: `PaymentTerminal.refund()` gets what was already refunded on that payment, so the same refund always has the same key. Never use a random idempotency key for money or stock.
- Signing in: a device is set up once after an email code, then takes a PIN at the register and Behind the Beard (`registerPins.ts`, `handlers/staffDevice.ts`). PINs never work on a device that isn't set up. Lock the row (`FOR UPDATE`) wherever tries are counted.
- Refund amounts come only from `refundLine()` in `packages/core/src/refund.ts` (running totals of what was paid per line). `refundPreview` and `refundSale` share `planRefund()`, so the screen shows exactly what happens.
- The receipt text (printed, on screen, emailed, texted) is built once in `packages/core/src/receipt.ts`.
- Day totals (Sales KPIs and end of day) come only from `moneyTotals()` in `services/api/src/handlers/totals.ts`. Imported orders (`sales.source = 'import'`) have no receipt number or payments and never count there; register queries filter `source = 'register'`.
- Every PGlite instance takes `PGLITE_OPTIONS` (the parsers). Use it for any new `new PGlite()`.
- Shell edits: template backticks inside `node -e "..."` break in bash and PowerShell. Use the editor tools or a script file in the scratchpad.
- Square's webhook (`services/store-api/src/square/webhook.ts`) checks the signature over the exact notification URL plus the raw body, then asks Square whether the order is paid before `markPaid()`; the body alone never marks an order paid.
- Customer-facing calls go through `invokePublic` and the `publicHandlers` registry in `services/api/src/public/`, never `invoke`: the customer id comes from the session token, not the input. Sign-in codes and sessions are in `public/account.ts`; the code rules are in `packages/core/src/signin.ts`.
- New demo data: add a part to `ensureDemo` in `packages/db/seed/demo.ts` through `once(...)`, so existing demo browsers get it once.
