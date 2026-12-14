import type { SoldSale } from "./checkout/soldSale";

/** A finished token checkout sale's words as JSON keeps them: amounts as strings. */
export type StoredSale = {
  token?: { mint: string; symbol: string };
  packPaid?: string;
  got:
    | { kind: "usdc" | "usdc-left" }
    | { kind: "token"; amount: string; decimals: number; signature: string }
    | { kind: "worth"; about?: { amount: string; decimals: number } };
};

export type SoldRecord = {
  card: string;
  name: string;
  imageUrl?: string;
  refund?: string;
  price?: string;
  at: number;
  signature?: string;
  /** Sold through its token checkout: what she got, for Sold history to say as the sold screen did. */
  sale?: StoredSale;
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

/** Keeps a finished sale's words on the record of that sale (matched by its signature); a swap still running is not one. */
export function recordSaleFacts(store: Store, wallet: string, card: string, sale: SoldSale): void {
  const record = soldRecord(store, wallet, card);
  if (!record || record.signature !== sale.saleSignature) return;
  const { got } = sale;
  const stored: StoredSale["got"] | undefined =
    got.kind === "usdc" || got.kind === "usdc-left"
      ? { kind: got.kind }
      : got.kind === "token"
        ? { kind: "token", amount: got.amount.toString(), decimals: got.decimals, signature: got.signature }
        : got.kind === "worth"
          ? {
              kind: "worth",
              ...(got.about
                ? { about: { amount: got.about.amount.toString(), decimals: got.about.decimals } }
                : {}),
            }
          : undefined;
  if (!stored) return;
  const next: StoredSale = {
    ...(sale.token ? { token: sale.token } : {}),
    ...(sale.packPaid !== undefined ? { packPaid: sale.packPaid.toString() } : {}),
    got: stored,
  };
  if (JSON.stringify(record.sale) === JSON.stringify(next)) return;
  recordSold(store, wallet, { ...record, sale: next });
}

/** The sale a record keeps, as the sold screen's words read it; undefined for a record with none. */
export function saleOfRecord(record: SoldRecord | undefined): SoldSale | undefined {
  const kept = record?.sale;
  if (!kept || record.refund === undefined || record.signature === undefined) return undefined;
  const { got } = kept;
  return {
    usdc: BigInt(record.refund),
    saleSignature: record.signature,
    got:
      got.kind === "token"
        ? { kind: "token", amount: BigInt(got.amount), decimals: got.decimals, signature: got.signature }
        : got.kind === "worth"
          ? {
              kind: "worth",
              ...(got.about
                ? { about: { amount: BigInt(got.about.amount), decimals: got.about.decimals } }
                : {}),
            }
          : { kind: got.kind },
    ...(kept.token ? { token: kept.token } : {}),
    ...(kept.packPaid !== undefined ? { packPaid: BigInt(kept.packPaid) } : {}),
  };
}
