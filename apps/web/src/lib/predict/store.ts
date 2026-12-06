import { type LoanRef, loanKey, rememberLastLoan } from "../loanRef";
import type { SimBet } from "./sim";

type CardSeen = { cardName?: string; cardImage?: string };

export type StoredBet =
  | {
      kind: "failed";
      card: string;
      loanNumber: bigint;
      owner: string;
      message: string;
    }
  | (CardSeen & {
      kind: "order";
      card: string;
      loanNumber: bigint;
      owner: string;
      marketId: string;
      title: string;
      label: string;
      isYes: boolean;
      amount: bigint;
      closeTime: bigint;
      placedAt: bigint;
      orderPubkey: string | null;
      positionPubkey: string | null;
      contractsMicro: bigint | null;
      feeUsd: bigint | null;
      signature: string;
    })
  | (CardSeen & {
      kind: "stand-in";
      card: string;
      loanNumber: bigint;
      owner: string;
      title: string;
      label: string;
      amount: bigint;
      bet: SimBet;
      resolvedAt: bigint | null;
      result: "yes" | "no" | null;
    });

export type PlacedBet = Exclude<StoredBet, { kind: "failed" }>;

const BIG = "$big:";

export const bigintReplacer = (_: string, v: unknown) => (typeof v === "bigint" ? `${BIG}${v}` : v);
export const bigintReviver = (_: string, v: unknown) =>
  typeof v === "string" && v.startsWith(BIG) ? BigInt(v.slice(BIG.length)) : v;

export function encodeBet(bet: StoredBet): string {
  return JSON.stringify(bet, bigintReplacer);
}

export function decodeBet(text: string): StoredBet {
  const bet = JSON.parse(text, bigintReviver) as StoredBet;
  if (
    (bet.kind !== "order" && bet.kind !== "stand-in" && bet.kind !== "failed") ||
    typeof bet.card !== "string" ||
    typeof bet.loanNumber !== "bigint"
  )
    throw new Error("Not a saved bet");
  return bet;
}

export function saveBet(bet: StoredBet, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(loanKey("prediction", bet), encodeBet(bet));
    rememberLastLoan({ card: bet.card, loanNumber: bet.loanNumber }, storage);
  } catch {}
}

export function loadBet(
  ref: LoanRef,
  storage: Pick<Storage, "getItem"> = localStorage,
): StoredBet | undefined {
  try {
    const raw = storage.getItem(loanKey("prediction", ref));
    return raw ? decodeBet(raw) : undefined;
  } catch {
    return undefined;
  }
}

export function betSummary(bet: PlacedBet): {
  title: string;
  label: string;
  isYes: boolean;
  amount: bigint;
  closeTime: bigint;
} {
  return bet.kind === "order"
    ? { title: bet.title, label: bet.label, isYes: bet.isYes, amount: bet.amount, closeTime: bet.closeTime }
    : {
        title: bet.title,
        label: bet.label,
        isYes: bet.bet.isYes,
        amount: bet.amount,
        closeTime: bet.bet.closeTime,
      };
}

export function takenPositions(
  storage: Pick<Storage, "length" | "key" | "getItem"> = localStorage,
): Set<string> {
  const taken = new Set<string>();
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith("kasor:prediction:")) continue;
      const bet = decodeBet(storage.getItem(key) ?? "");
      if (bet.kind === "order" && bet.positionPubkey) taken.add(bet.positionPubkey);
    }
  } catch {}
  return taken;
}

export function listBets(
  owner: string,
  storage: Pick<Storage, "length" | "key" | "getItem"> = localStorage,
): PlacedBet[] {
  const bets: PlacedBet[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith("kasor:prediction:")) continue;
      try {
        const bet = decodeBet(storage.getItem(key) ?? "");
        if (bet.kind !== "failed" && bet.owner === owner) bets.push(bet);
      } catch {}
    }
  } catch {}
  const at = (bet: PlacedBet) => (bet.kind === "order" ? bet.placedAt : bet.bet.placedAt);
  return bets.sort((a, b) => (at(a) > at(b) ? -1 : at(a) < at(b) ? 1 : 0));
}
