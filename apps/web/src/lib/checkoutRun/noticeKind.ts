import { BALANCE_CHANGED, CHANGED, PREVIOUS_SWAP } from "../checkout/payment";
import { STALE_APPROVAL } from "../checkout/session";
import { OTHER_TAB, UNCONFIRMED } from "../flow";
import { LAST_STILL_OPENING } from "../purchaseWords";
import { DECLINED } from "../rpcRetry";
import type { ToastKind } from "../toasts";
import { CHECKING_OWNERSHIP, WRONG_WALLET } from "./card";
import { CHECKING_SWAP } from "./shelf";
import {
  CHECKING_PAYMENT,
  NO_SECRET,
  PACK_OPENING,
  PRICE_RENEWED,
  QUOTE_EXPIRED,
  READING_CHECKOUT,
  RESUMED,
  REVIEW,
} from "./words";

/** Where the checkout is, with nothing wrong: these stay in the page beside the buttons they explain. */
const NOTES = new Set([
  REVIEW,
  CHECKING_PAYMENT,
  PACK_OPENING,
  NO_SECRET,
  RESUMED,
  READING_CHECKOUT,
  CHECKING_SWAP,
  CHECKING_OWNERSHIP,
]);
const WAITING = /^Another (sale|swap) approval is open\./;
/** Which wallet the app's checkout window needs before it can go on. */
const CONNECT = /^Connect the wallet /;
/** A press that came before something was read: the line stays by the button, so a second press is not silent. */
const NOT_READ_YET = /^Wait for /;

/** Nothing was lost and she can go on from here. */
const WARNINGS = new Set([
  PRICE_RENEWED,
  QUOTE_EXPIRED,
  STALE_APPROVAL,
  CHANGED,
  BALANCE_CHANGED,
  PREVIOUS_SWAP,
  UNCONFIRMED,
  OTHER_TAB,
  LAST_STILL_OPENING,
]);

/**
 * How a checkout notice is said: a warning or an error is a toast, and `undefined` is a note that stays in the page.
 * Words nobody listed are a refusal, so they are an error.
 */
export function noticeKind(notice: string): Exclude<ToastKind, "plain"> | undefined {
  if (
    NOTES.has(notice) ||
    WAITING.test(notice) ||
    CONNECT.test(notice) ||
    NOT_READ_YET.test(notice) ||
    notice.startsWith(WRONG_WALLET)
  )
    return undefined;
  if (WARNINGS.has(notice) || notice.startsWith(DECLINED)) return "warning";
  return "error";
}
