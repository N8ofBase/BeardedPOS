// What Amazon SES reports about the register's bulk email: delivered, bounced, marked as spam. SES sends
// it to an SNS topic, which calls the store's Lambda (infra/lib/store-demo-stack.ts). recordSesEvent()
// puts it on the Email page and stops email to addresses that bounced or complained.
import { recordSesEvent, type SesEvent } from "@bearded/api";
import { withBusiness } from "@bearded/db";
import type { StoreCtx } from "./context.ts";

/** The SNS event Lambda gets. */
export interface SesNotice {
  Records: { Sns: { Message: string } }[];
}

export const isSesNotice = (e: unknown): e is SesNotice =>
  Array.isArray((e as SesNotice | null)?.Records) && !!(e as SesNotice).Records[0]?.Sns;

/** SES's own event as ours, or null for anything we don't keep. */
export function readSesMessage(message: string): SesEvent | null {
  let m: { eventType?: unknown; mail?: { messageId?: unknown }; bounce?: { bounceType?: unknown } };
  try {
    m = JSON.parse(message) as typeof m;
  } catch {
    return null;
  }
  const messageId = m?.mail?.messageId;
  if (typeof messageId !== "string") return null;
  if (m.eventType === "Delivery") return { type: "Delivery", messageId };
  if (m.eventType === "Complaint") return { type: "Complaint", messageId };
  if (m.eventType === "Bounce")
    return { type: "Bounce", messageId, permanent: m.bounce?.bounceType === "Permanent" };
  return null;
}

export async function recordSesNotice(ctx: StoreCtx, notice: SesNotice): Promise<void> {
  if (!ctx.pos) throw new Error("The register is off, so this email report can't be kept yet.");
  for (const r of notice.Records) {
    const e = readSesMessage(r.Sns.Message);
    if (!e) continue;
    await withBusiness(ctx.pos, ctx.config.businessId, async (trx) => {
      const send = await trx
        .selectFrom("email_sends")
        .select("id")
        .where("ses_message_id", "=", e.messageId)
        .executeTakeFirst();
      // A bounce can come back before its batch is saved. Failing here has it sent again in a minute.
      // (A test email is never saved, so its bounce is dropped after two more tries.)
      if (!send && e.type !== "Delivery") throw new Error(`email ${e.messageId}: not on file yet`);
      await recordSesEvent(trx, ctx.config.businessId, e);
    });
  }
}
