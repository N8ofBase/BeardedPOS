// Beard Buddy online: the register's rules (packages/core/src/loyalty.ts), plus what the store
// adds on top. A web order can use rewards only when the shopper is signed in.
import { LEDGER_LABEL as REGISTER_LABEL } from "@bearded/core/loyalty";
import type { LedgerKind as RegisterKind } from "@bearded/core/loyalty";

export {
  BIRTHDAY_BUCKS,
  birthdayGiftDue,
  BUCKS_PER_REWARD,
  bucksEarned,
  bucksLabel,
  MIN_REWARD_ORDER_CENTS,
  PROGRAM_NAME,
  refundBucks,
  REWARD_CENTS,
  REWARD_NAME,
  rewardsAllowed,
  WELCOME_BUCKS,
} from "@bearded/core/loyalty";

/** An unpaid checkout is closed after this long: its Square page stops working, then its Bucks come back. */
export const HOLD_HOURS = 24;

/** The register's kinds (the welcome gift among them). */
export type LedgerKind = RegisterKind;

export const LEDGER_LABEL: Record<LedgerKind, string> = REGISTER_LABEL;
