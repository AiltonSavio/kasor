import { NETWORK } from "./config";

const KEY = "card-margin:just-ripped";
const PURCHASE_KEY = "card-margin:just-ripped-purchase";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The mark names the network, the wallet that ripped and the Card: another wallet in the same tab is never told "it is yours". */
const mark = (card: string, wallet: string) => `${NETWORK}:${wallet}:${card}`;

/** Marks a Card as just ripped by `wallet`, so its screen offers the Reveal's three choices (Keep, Sell, Borrow and trade) once. */
export function markJustRipped(store: Store, card: string, wallet: string, purchaseId?: string): void {
  try {
    store.setItem(KEY, mark(card, wallet));
    // one entry per wallet and Card, so another wallet's rip in the same tab does not write over this one
    if (purchaseId) store.setItem(`${PURCHASE_KEY}:${mark(card, wallet)}`, purchaseId);
    else store.removeItem(`${PURCHASE_KEY}:${mark(card, wallet)}`);
  } catch {
    // storage blocked: the Card's screen simply shows its usual two actions
  }
}

/** Whether this Card is the one `wallet` just ripped, without using the mark up: its screen may open on what the rip already knows. */
export function isJustRipped(
  store: Pick<Store, "getItem">,
  card: string,
  wallet: string | undefined,
): boolean {
  try {
    return wallet !== undefined && store.getItem(KEY) === mark(card, wallet);
  } catch {
    return false;
  }
}

/**
 * The Purchase that rip was, when the mark is this wallet's for this Card: the Card's screen asks the server about that
 * Purchase's own delivery, because the same Card can have been pulled before.
 */
export function justRippedPurchase(
  store: Pick<Store, "getItem">,
  card: string,
  wallet: string | undefined,
): string | undefined {
  try {
    if (wallet === undefined) return undefined;
    return store.getItem(`${PURCHASE_KEY}:${mark(card, wallet)}`) ?? undefined;
  } catch {
    return undefined;
  }
}

/** True once for the Card `wallet` just ripped; a reload, another Card, another wallet or a later visit gets false. */
export function takeJustRipped(store: Store, card: string, wallet: string | undefined): boolean {
  try {
    if (wallet === undefined || store.getItem(KEY) !== mark(card, wallet)) return false;
    store.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
