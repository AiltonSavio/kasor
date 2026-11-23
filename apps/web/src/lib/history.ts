// Cards this browser saw sold. The chain keeps no record of a sale once the Card is gone, so "sold" is known only
// from here: a Card sold from another browser shows no sale. Kept per wallet in localStorage.
export type SoldRecord = { card: string; name: string; imageUrl?: string; refund: string; at: number };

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
