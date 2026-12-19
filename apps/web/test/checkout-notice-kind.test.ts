import { expect, it } from "vitest";
import { BALANCE_CHANGED, CHANGED, PREVIOUS_SWAP } from "@/lib/checkout/payment";
import { approvalWords, STALE_APPROVAL } from "@/lib/checkout/session";
import { CHECKING_OWNERSHIP } from "@/lib/checkoutRun/card";
import { noticeKind } from "@/lib/checkoutRun/noticeKind";
import { CHECKING_SWAP } from "@/lib/checkoutRun/shelf";
import {
  CHECKING_PAYMENT,
  declinedHold,
  NO_SECRET,
  PACK_OPENING,
  PRICE_RENEWED,
  QUOTE_EXPIRED,
  READING_CHECKOUT,
  RESUMED,
  REVIEW,
  SALE_DECLINED,
  SWAP_DECLINED,
  SWAP_NOT_LANDED,
} from "@/lib/checkoutRun/words";
import { OTHER_TAB, UNCONFIRMED } from "@/lib/flow";
import { LAST_STILL_OPENING } from "@/lib/purchaseWords";
import { DECLINED } from "@/lib/rpcRetry";

it.each([
  REVIEW,
  CHECKING_PAYMENT,
  PACK_OPENING,
  NO_SECRET,
  RESUMED,
  READING_CHECKOUT,
  CHECKING_SWAP,
  CHECKING_OWNERSHIP,
  "This checkout is for the wallet 9xAn…2222. Connect it to go on.",
  "Connect the wallet 9xAn…2222 to continue.",
  "Connect the wallet that paid for this Pack.",
  "Wait for the token price and try again.",
  "Wait for your checkout to load.",
  approvalWords("sale", 12),
  approvalWords("swap", 1),
])("a note on where the checkout is stays in the page: %s", (notice) => {
  expect(noticeKind(notice)).toBeUndefined();
});

it.each([
  DECLINED,
  SWAP_DECLINED,
  SALE_DECLINED,
  declinedHold(DECLINED, Date.UTC(2026, 11, 18, 12)) ?? "",
  PRICE_RENEWED,
  QUOTE_EXPIRED,
  STALE_APPROVAL,
  CHANGED,
  BALANCE_CHANGED,
  PREVIOUS_SWAP,
  UNCONFIRMED,
  OTHER_TAB,
  LAST_STILL_OPENING,
])("nothing was lost and she can go on, so it is a warning: %s", (notice) => {
  expect(noticeKind(notice)).toBe("warning");
});

it.each([
  SWAP_NOT_LANDED,
  "This Card is no longer in this wallet. Check its latest transfer before continuing.",
  "Sale failed. The Card is still in your wallet.",
  "You need $4.20 more USDC.",
  "The sale was not submitted. Check your checkout before trying again.",
  "Anything the checkout was refused with",
])("a refusal or a failure is an error: %s", (notice) => {
  expect(noticeKind(notice)).toBe("error");
});
