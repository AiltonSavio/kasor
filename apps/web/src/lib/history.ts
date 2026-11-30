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
  /** Absent while the confirmed sale is waiting for its wallet balance changes to be read. */
  refund?: string;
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

/** Attach the payout to the same sale even if another tab has since sold the Card again. */
export function recordSalePayout(
  store: Store,
  wallet: string,
  card: string,
  signature: string,
  amount: bigint,
): void {
  const sale = soldRecord(store, wallet, card);
  if (sale?.signature === signature) recordSold(store, wallet, { ...sale, refund: amount.toString() });
}

/** The browser's storage, or an empty one where it is blocked. */
export function browserStore(): Store {
  try {
    return localStorage;
  } catch {
    return { getItem: () => null, setItem: () => undefined };
  }
}

/**
 * The record to keep for a sale found on chain (the Bot's after the Deadline, or a give-up from another screen), with its
 * transaction so the Sold row and its receipt keep the explorer link. Undefined when nothing new is learnt: the sale is
 * already recorded with its link, or the exit was not a sale.
 */
export function saleRecordFromExit(input: {
  exit: { kind: string; price?: bigint; toPlayer?: bigint; signature?: string } | undefined;
  card: string;
  name: string;
  imageUrl?: string;
  existing: SoldRecord | undefined;
  at: number;
}): SoldRecord | undefined {
  const { exit, existing } = input;
  if (exit?.kind !== "settled" || exit.price === undefined || exit.toPlayer === undefined) return undefined;
  if (existing?.signature !== undefined && existing.signature !== exit.signature) return undefined;
  if (existing?.refund !== undefined && (existing.signature !== undefined || exit.signature === undefined))
    return undefined;
  return {
    card: input.card,
    name: existing?.name ?? input.name,
    imageUrl: existing?.imageUrl ?? input.imageUrl,
    refund: exit.toPlayer.toString(),
    price: exit.price.toString(),
    at: existing?.at ?? input.at,
    ...(exit.signature ? { signature: exit.signature } : {}),
  };
}
