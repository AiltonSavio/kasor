import type { SimBet } from "./sim";

/** A bet the Player placed, remembered in this browser per Card so a reload finds it again. */
export type StoredBet =
  | {
      kind: "order";
      card: string;
      owner: string;
      marketId: string;
      title: string;
      label: string;
      isYes: boolean;
      /** USDC base units the Player put in. */
      amount: bigint;
      closeTime: bigint;
      placedAt: bigint;
      orderPubkey: string | null;
      positionPubkey: string | null;
      /** What the build announced: contracts in micro-contracts, and the fee, in USD micro-units. */
      contractsMicro: bigint | null;
      feeUsd: bigint | null;
      signature: string;
    }
  | {
      kind: "stand-in";
      card: string;
      owner: string;
      title: string;
      label: string;
      amount: bigint;
      bet: SimBet;
      /** The first time the market was seen with a result, as Unix seconds. */
      resolvedAt: bigint | null;
      result: "yes" | "no" | null;
    };

const KEY = (card: string) => `card-margin:prediction:${card}`;
const BIG = "$big:";

const replacer = (_: string, v: unknown) => (typeof v === "bigint" ? `${BIG}${v}` : v);
const reviver = (_: string, v: unknown) =>
  typeof v === "string" && v.startsWith(BIG) ? BigInt(v.slice(BIG.length)) : v;

export function encodeBet(bet: StoredBet): string {
  return JSON.stringify(bet, replacer);
}

export function decodeBet(text: string): StoredBet {
  const bet = JSON.parse(text, reviver) as StoredBet;
  if ((bet.kind !== "order" && bet.kind !== "stand-in") || typeof bet.card !== "string")
    throw new Error("Not a saved bet");
  return bet;
}

export function saveBet(bet: StoredBet, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(KEY(bet.card), encodeBet(bet));
  } catch {
    // storage can be blocked; the bet is then not remembered
  }
}

export function loadBet(
  card: string,
  storage: Pick<Storage, "getItem"> = localStorage,
): StoredBet | undefined {
  try {
    const raw = storage.getItem(KEY(card));
    return raw ? decodeBet(raw) : undefined;
  } catch {
    return undefined;
  }
}
