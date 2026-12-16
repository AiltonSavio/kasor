import { OPERATOR_EMAIL } from "./operator";
import type { PackStuck } from "./packWait";
import type { PurchaseView } from "./purchaseView";

export type PurchaseList = { network: string; wallet: string; seq: number; purchases: PurchaseView[] };

export const LAST_STILL_OPENING = "Your last pack is still opening.";

const CONFIRMING =
  "Your last pack is still being confirmed. If the payment went through, it will appear here as soon as the vault opens it.";
const CONFIRMED = "Your last payment is confirmed. The pack will appear here as soon as the vault opens it.";
const NOT_OPENED =
  "The vault did not open this pack in time. We are checking with it. Keep your payment's link:";
const REFUNDED = "The vault refunded this pack.";
const SHOW_PAYMENT_AFTER_MS = 10 * 60_000;

/** A time of day, with its day when that is not today: "14:00", "Thu 17 Dec, 00:30". */
function clock(at: number, now: number, timeZone?: string): string {
  const zone = { timeZone, hour12: false } as const;
  const time = new Date(at).toLocaleTimeString("en-GB", { ...zone, hour: "2-digit", minute: "2-digit" });
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString("en-GB", { ...zone, weekday: "short", day: "numeric", month: "short" });
  return day(at) === day(now) ? time : `${day(at).replace(",", "")}, ${time}`;
}

/** What the buyer of a paid Pack that has not opened is told, and the link beside it: the refund's once there is one. */
export function stuckNotice(
  stuck: PackStuck,
  payment: string | undefined,
  now: number,
  timeZone?: string,
): { text: string; signature: string | undefined } {
  if (stuck.kind === "refunded") return { text: REFUNDED, signature: stuck.refund ?? undefined };
  if (stuck.kind === "checking") return { text: NOT_OPENED, signature: payment };
  const at = (ms: number) => clock(ms, now, timeZone);
  const back =
    now < stuck.refundBy
      ? `comes back automatically by about ${at(stuck.refundBy)}, to the account that paid, as long as that account is still open.`
      : undefined;
  const text =
    stuck.kind === "not-covered"
      ? `The machine is out of Cards right now, so your Pack is not opened yet. We keep trying until ${at(stuck.tryUntil)}. If it stays closed, your payment ${back}`
      : back
        ? `Your Pack was paid for but could not be opened in time. Your payment ${back}`
        : `Your Pack was paid for but could not be opened in time. Its payment was due back by about ${at(stuck.refundBy)}, to the account that paid. If it has not arrived, write to ${OPERATOR_EMAIL}.`;
  return { text: `${text} Your payment:`, signature: payment };
}

export function purchaseNotice(
  p: PurchaseView,
  now: number,
  { timeZone }: { timeZone?: string } = {},
): { text: string; signature: string | undefined } | undefined {
  if (p.card) return undefined;
  if (p.stuck) return stuckNotice(p.stuck, p.signature, now, timeZone);
  if (p.payment !== "accepted" && p.payment !== "paid") return undefined;
  const confirmed =
    p.payment === "paid" ||
    ((p.chain.seen === "confirmed" || p.chain.seen === "finalized") && !p.chain.error);
  if (!confirmed) return { text: CONFIRMING, signature: undefined };
  const waited = now - (p.acceptedAt ?? p.createdAt) > SHOW_PAYMENT_AFTER_MS;
  return { text: CONFIRMED, signature: waited ? p.signature : undefined };
}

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

export function unfinishedPurchase(p: PurchaseView): boolean {
  return !p.card && !p.resolution && (p.payment === "accepted" || p.payment === "paid");
}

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

export function cardArriving(purchases: readonly PurchaseView[] | undefined, card: string): boolean {
  return (purchases ?? []).some((p) => p.card?.address === card && !p.card.final);
}

/** A delivered Card is trusted to have left only this long after its delivery: a lagging node still shows the machine. */
const SETTLED_MS = 60_000;

export function leftTheWallet(read: {
  wallet: string;
  owner: string | undefined;
  loanPlayer: string | undefined;
  deliveredAgoMs: number;
}): boolean {
  if (read.deliveredAgoMs < SETTLED_MS || read.owner === undefined) return false;
  return read.owner !== read.wallet && read.loanPlayer !== read.wallet;
}

/** What the chain's two reads of a delivered Card say so far: its record and the Loan on it, if any. */
export type DeliveredRead =
  | { owner: string | undefined; loanPlayer: string | undefined; at: number }
  | "reading"
  | "failed";

/** The read of a delivered Card from its two queries: answered only when both are, failed when either gave up. */
export function deliveredRead(
  info: { data: { owner: string | undefined } | undefined; isError: boolean; dataUpdatedAt: number },
  loan: { data: { player: string } | null | undefined; isError: boolean },
): DeliveredRead {
  if (info.data && loan.data !== undefined)
    return { owner: info.data.owner, loanPlayer: loan.data?.player, at: info.dataUpdatedAt };
  return info.isError || loan.isError ? "failed" : "reading";
}

/**
 * Whether Your Cards lists a delivered Card as from its Pack. While the reads that say whose it is are out it is not
 * listed, or a Card that left days ago would show for the moment they take. A Card delivered in the minute before the
 * screen opened is listed at once: no read could say it left yet (and the choice is made once, from when the screen
 * opened, so the Card never goes and comes back). A read that failed lists it: only the chain takes a Card off the list.
 */
export function deliveredCard(d: {
  wallet: string;
  deliveredAt: number;
  openedAt: number;
  read: DeliveredRead;
}): "reading" | "left" | "here" {
  if (d.read === "failed") return "here";
  if (d.read === "reading") return d.openedAt - d.deliveredAt < SETTLED_MS ? "here" : "reading";
  const { owner, loanPlayer, at } = d.read;
  return leftTheWallet({ wallet: d.wallet, owner, loanPlayer, deliveredAgoMs: at - d.deliveredAt })
    ? "left"
    : "here";
}

export function cardFinal(purchases: readonly PurchaseView[] | undefined, card: string): boolean {
  return (purchases ?? []).some((p) => p.card?.address === card && p.card.final);
}

export function moneyMustWait(
  purchases: readonly PurchaseView[] | undefined,
  card: string,
  justRipped: boolean,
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
