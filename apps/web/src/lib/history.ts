// Cards this browser saw sold. The chain keeps no record of a sale once the Card is gone, so "sold" is known only
// from here: a Card sold from another browser shows no sale. Kept per wallet in localStorage.
/**
 * `refund` is what the Player received, in USDC base units. `price` is what the Card was sold for, when that is more than
 * the Player received (a sale that first repaid a Loan); a direct Sell has no `price`: the Player received all of it.
 */
export type SoldRecord = {
  card: string;
  name: string;
  imageUrl?: string;
  refund: string;
  price?: string;
  at: number;
  /** The sale's transaction, when known: a link to it is shown on the row. */
  signature?: string;
};

type Store = Pick<Storage, "getItem" | "setItem">;

const key = (wallet: string) => `card-margin:sold:${wallet}`;

export function readSold(store: Store, wallet: string): SoldRecord[] {
  try {
    const parsed: unknown = JSON.parse(store.getItem(key(wallet)) ?? "[]");
    return Array.isArray(parsed) ? (parsed as SoldRecord[]).filter((r) => typeof r?.card === "string") : [];
  } catch {
    return [];
  }
}

export function recordSold(store: Store, wallet: string, record: SoldRecord): void {
  const others = readSold(store, wallet).filter((r) => r.card !== record.card);
  try {
    store.setItem(key(wallet), JSON.stringify([record, ...others].sort((a, b) => b.at - a.at)));
  } catch {
    // Storage blocked: the sale just is not listed afterwards.
  }
}

export function soldRecord(store: Store, wallet: string, card: string): SoldRecord | undefined {
  return readSold(store, wallet).find((r) => r.card === card);
}

/** The browser's storage, or an empty one where it is blocked. */
export function browserStore(): Store {
  try {
    return localStorage;
  } catch {
    return { getItem: () => null, setItem: () => undefined };
  }
}
