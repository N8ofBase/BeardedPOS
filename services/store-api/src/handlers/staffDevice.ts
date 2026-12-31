// Behind the Beard with digits: on a device set up for PINs (the same devices and PINs as the register,
// registerPins.ts), staff tap their name and enter their PIN. A device is set up once, by someone who
// signed in on it with an email code. Digits alone never work from any other device.
import type { StaffDevice } from "@bearded/store-core";
import { pinProblem } from "@bearded/core";
import type { StoreCtx } from "../context.ts";
import { withBusiness } from "../db.ts";
import { asObject, HttpError, ok, type ApiRequest, type ApiResponse } from "../http.ts";
import { addDevice, checkPin, deviceOf, hashPin, savePin } from "../registerPins.ts";
import { isStaffEmail, requireStaff, startStaffSession, STAFF_COOKIE } from "./staff.ts";

const NONE: StaffDevice = { device: null, staff: [], hasPin: false, canSetUp: false };

/** Is this device set up, who may sign in on it, and (signed in) whether you have a PIN already. */
export async function staffDevice(ctx: StoreCtx, req: ApiRequest): Promise<ApiResponse> {
  if (!ctx.pos) return ok(NONE);
  const email = req.cookies[STAFF_COOKIE] ? await requireStaff(ctx, req).catch(() => null) : null;
  return ok(
    await withBusiness(ctx.db, ctx.config.businessId, async (sql): Promise<StaffDevice> => {
      const device = await deviceOf(sql, req);
      const { rows } = await sql.query<{
        id: string;
        name: string;
        email: string;
        role: string;
        pin: boolean;
      }>(
        `SELECT s.id, s.name, s.email, s.role, (p.staff_id IS NOT NULL) AS pin
         FROM staff s LEFT JOIN staff_pins p ON p.staff_id = s.id
         WHERE s.active AND s.email IS NOT NULL ORDER BY lower(s.name)`,
      );
      const team = rows.filter((r) => isStaffEmail(ctx.config, r.email));
      const mine = email ? team.find((r) => r.email.toLowerCase() === email.toLowerCase()) : undefined;
      return {
        device: device ? device.name : null,
        // Names show only on a set-up device.
        staff: device ? team.filter((r) => r.pin).map((r) => ({ id: r.id, name: r.name })) : [],
        hasPin: !!mine?.pin,
        canSetUp: mine?.role === "owner" || mine?.role === "manager",
      };
    }),
  );
}

export async function staffPinSignIn(ctx: StoreCtx, req: ApiRequest): Promise<ApiResponse> {
  if (!ctx.pos) throw new HttpError(404, "Not found.");
  const outcome = await withBusiness(ctx.db, ctx.config.businessId, async (sql) => {
    const r = await checkPin(sql, req);
    if (r instanceof HttpError) return r;
    const { rows } = await sql.query<{ email: string | null }>("SELECT email FROM staff WHERE id = $1", [
      r.staffId,
    ]);
    const email = rows[0]?.email?.toLowerCase();
    if (!email || !isStaffEmail(ctx.config, email))
      return new HttpError(403, "You’re not on the Behind the Beard team list.");
    return startStaffSession(ctx, sql, email, r.device.id);
  });
  // A wrong try is counted, so the error comes after the commit.
  if (outcome instanceof HttpError) throw outcome;
  return outcome;
}

/** After an email code: sets your PIN (or keeps the one you have) and sets up this device. */
export async function setUpStaffDevice(ctx: StoreCtx, req: ApiRequest): Promise<ApiResponse> {
  const email = await requireStaff(ctx, req);
  if (!ctx.pos) throw new HttpError(404, "Not found.");
  const body = asObject(req.body);
  const pin = typeof body.pin === "string" && body.pin ? body.pin : null;
  const problem = pin === null ? null : pinProblem(pin);
  if (problem) throw new HttpError(400, problem);
  const hash = pin === null ? null : await hashPin(pin);
  return withBusiness(ctx.db, ctx.config.businessId, async (sql) => {
    const { rows } = await sql.query<{ id: string; role: string; pin: boolean }>(
      `SELECT s.id, s.role, (p.staff_id IS NOT NULL) AS pin
       FROM staff s LEFT JOIN staff_pins p ON p.staff_id = s.id WHERE lower(s.email) = $1 AND s.active`,
      [email.toLowerCase()],
    );
    const me = rows[0];
    if (!me || (me.role !== "owner" && me.role !== "manager"))
      throw new HttpError(403, "Only an owner or manager in the register’s Settings can set up a device.");
    if (!hash && !me.pin) throw new HttpError(400, "Pick a PIN first.");
    if (hash) await savePin(sql, ctx.config.businessId, me.id, hash);
    return addDevice(ctx, sql, req, me.id, body.name);
  });
}
