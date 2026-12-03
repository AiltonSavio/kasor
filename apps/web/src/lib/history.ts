export type SoldRecord = {
  card: string;
  name: string;
  imageUrl?: string;
  refund?: string;
  price?: string;
  at: number;
  signature?: string;
};

type Store = Pick<Storage, "getItem" | "setItem">;

const key = (wallet: string) => `kasor:sold:${wallet}`;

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
  } catch {}
}

export function soldRecord(store: Store, wallet: string, card: string): SoldRecord | undefined {
  return readSold(store, wallet).find((r) => r.card === card);
}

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

export function browserStore(): Store {
  try {
    return localStorage;
  } catch {
    return { getItem: () => null, setItem: () => undefined };
  }
}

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
