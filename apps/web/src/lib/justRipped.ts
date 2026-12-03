import { NETWORK } from "./config";

const KEY = "kasor:just-ripped";
const PURCHASE_KEY = "kasor:just-ripped-purchase";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const mark = (card: string, wallet: string) => `${NETWORK}:${wallet}:${card}`;

export function markJustRipped(store: Store, card: string, wallet: string, purchaseId?: string): void {
  try {
    store.setItem(KEY, mark(card, wallet));
    if (purchaseId) store.setItem(`${PURCHASE_KEY}:${mark(card, wallet)}`, purchaseId);
    else store.removeItem(`${PURCHASE_KEY}:${mark(card, wallet)}`);
  } catch {}
}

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

export function takeJustRipped(store: Store, card: string, wallet: string | undefined): boolean {
  try {
    if (wallet === undefined || store.getItem(KEY) !== mark(card, wallet)) return false;
    store.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
