const KEY = "card-margin:just-ripped";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Marks a Card as just ripped, so its screen offers the Reveal's three choices (Keep, Sell, Borrow and trade) once. */
export function markJustRipped(store: Store, card: string): void {
  try {
    store.setItem(KEY, card);
  } catch {
    // storage blocked: the Card's screen simply shows its usual two actions
  }
}

/** True once for the Card that was just ripped; a reload, another Card or a Card opened later from Your Cards gets false. */
export function takeJustRipped(store: Store, card: string): boolean {
  try {
    if (store.getItem(KEY) !== card) return false;
    store.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
