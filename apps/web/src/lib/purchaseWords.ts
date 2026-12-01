// What a Player reads about a paid pack, from the server's row and nothing else (ticket 61).
import type { PurchaseView } from "./purchaseView";

export type PurchaseList = { network: string; wallet: string; seq: number; purchases: PurchaseView[] };

export const LAST_STILL_OPENING = "Your last pack is still opening.";

const CONFIRMING =
  "Your last pack is still being confirmed. If the payment went through, it will appear here as soon as Collector Crypt opens it.";
const CONFIRMED =
  "Your last payment is confirmed. The pack will appear here as soon as Collector Crypt opens it.";
/** Approved by Ailton on 2026-11-30. It promises no refund: none was seen on devnet (61/facts-e1-e7.md, E5b). */
const NOT_OPENED =
  "Collector Crypt did not open this pack in time. We are checking with them. Keep your payment's link:";
const REFUNDED = "Collector Crypt refunded this pack.";
/** After this long with a confirmed payment and no Card, the payment itself is shown. */
const SHOW_PAYMENT_AFTER_MS = 10 * 60_000;

/** The one sentence for a Purchase, with the transaction to link when there is one; nothing once the Card is there. */
export function purchaseNotice(
  p: PurchaseView,
  now: number,
): { text: string; signature: string | undefined } | undefined {
  if (p.card) return undefined;
  if (p.resolution === "refunded") return { text: REFUNDED, signature: p.resolutionSignature };
  if (p.payment === "paid" && (p.overdue || p.resolution))
    return { text: NOT_OPENED, signature: p.signature };
  if (p.payment !== "accepted" && p.payment !== "paid") return undefined;
  const confirmed =
    p.payment === "paid" ||
    ((p.chain.seen === "confirmed" || p.chain.seen === "finalized") && !p.chain.error);
  if (!confirmed) return { text: CONFIRMING, signature: undefined };
  const waited = now - (p.acceptedAt ?? p.createdAt) > SHOW_PAYMENT_AFTER_MS;
  return { text: CONFIRMED, signature: waited ? p.signature : undefined };
}

/** One Pack-screen message after the overlay closes. Only the same Purchase can supersede an unanswered submit. */
export function ripPurchaseMessage(
  pending: PurchaseView | undefined,
  problem: string | { purchaseId: string; message: string } | undefined,
  now: number,
  balanceError?: string,
): { error?: string; hint?: string } {
  const notice = pending && purchaseNotice(pending, now);
  if (typeof problem === "string") {
    if (problem === LAST_STILL_OPENING && notice) return { hint: notice.text };
    return { error: problem };
  }
  if (problem && (pending?.id !== problem.purchaseId || (!notice && !pending.card))) {
    return { error: problem.message };
  }
  if (notice) return { hint: notice.text };
  if (pending) return { hint: LAST_STILL_OPENING };
  return balanceError ? { error: balanceError } : {};
}

/** A payment in flight, or a paid pack with no Card and no resolution: Your Cards must not invite another Rip. */
export function unfinishedPurchase(p: PurchaseView): boolean {
  return !p.card && !p.resolution && (p.payment === "accepted" || p.payment === "paid");
}

/** The Cards the server knows this wallet got from packs, less those the screen already shows a row for. */
export function serverCards(
  purchases: readonly PurchaseView[],
  shown: ReadonlySet<string>,
): { address: string; name: string; imageUrl: string | undefined; final: boolean }[] {
  return purchases.flatMap((p) =>
    p.card && !shown.has(p.card.address)
      ? [{ address: p.card.address, name: p.card.name, imageUrl: p.card.imageUrl, final: p.card.final }]
      : [],
  );
}

/**
 * The list to keep when an answer arrives: never one for another wallet or network, and never an older one over a newer
 * (the server counts every change in `seq`).
 */
export function mergePurchases(
  current: PurchaseList | undefined,
  arrived: PurchaseList,
  wallet: string,
  network: string,
): PurchaseList | undefined {
  if (arrived.wallet !== wallet || arrived.network !== network) return current;
  if (current && current.wallet === wallet && arrived.seq < current.seq) return current;
  return arrived;
}

/**
 * The server has checked this Card's delivery on chain but it is not final yet (a few seconds after a rip): the Card is
 * shown, and what moves money with it waits.
 */
export function cardArriving(purchases: readonly PurchaseView[] | undefined, card: string): boolean {
  return (purchases ?? []).some((p) => p.card?.address === card && !p.card.final);
}

/** A delivered Card is trusted to have left only this long after its delivery: a lagging node still shows the machine. */
const SETTLED_MS = 60_000;

/**
 * Whether a Card the server delivered has left the wallet, so its "from your pack" row can go: only when a read names
 * another owner, well after the delivery, and the Card is not in custody for this Player's own Loan. A read that failed
 * or has no owner retires nothing.
 */
export function leftTheWallet(read: {
  wallet: string;
  owner: string | undefined;
  loanPlayer: string | undefined;
  deliveredAgoMs: number;
}): boolean {
  if (read.deliveredAgoMs < SETTLED_MS || read.owner === undefined) return false;
  return read.owner !== read.wallet && read.loanPlayer !== read.wallet;
}

/** The server lists this Card with its delivery final: what moves money with it may go ahead. */
export function cardFinal(purchases: readonly PurchaseView[] | undefined, card: string): boolean {
  return (purchases ?? []).some((p) => p.card?.address === card && p.card.final);
}

/**
 * Whether Sell and Borrow must wait on this Card's screen. They wait while the server has not answered yet, while it
 * lists any delivery of this Card as not final (a Card can be pulled twice: an older, final delivery does not vouch for
 * a new one), and, for a Card that came straight from the rip, until the server lists it as final.
 */
export function moneyMustWait(
  purchases: readonly PurchaseView[] | undefined,
  card: string,
  justRipped: boolean,
  /** The Purchase the rip was, when known: then it is that Purchase's own delivery that must be final. */
  rippedPurchase?: string,
): boolean {
  if (purchases === undefined) return true;
  if (cardArriving(purchases, card)) return true;
  if (rippedPurchase) {
    const own = purchases.find((p) => p.id === rippedPurchase);
    return !(own?.card?.address === card && own.card.final);
  }
  return justRipped && !cardFinal(purchases, card);
}
