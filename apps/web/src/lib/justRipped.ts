import { NETWORK } from "./config";

const KEY = "card-margin:just-ripped";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The mark names the network, the wallet that ripped and the Card: another wallet in the same tab is never told "it is yours". */
const mark = (card: string, wallet: string) => `${NETWORK}:${wallet}:${card}`;

/** Marks a Card as just ripped by `wallet`, so its screen offers the Reveal's three choices (Keep, Sell, Borrow and trade) once. */
export function markJustRipped(store: Store, card: string, wallet: string): void {
  try {
    store.setItem(KEY, mark(card, wallet));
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
