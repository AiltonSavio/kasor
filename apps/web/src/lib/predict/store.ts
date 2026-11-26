import { type LoanRef, loanKey, rememberLastLoan } from "../loanRef";
import type { SimBet } from "./sim";

/** A bet the Player placed, remembered in this browser per Loan so a reload finds it again. */
export type StoredBet =
  | {
      /** The Loan paid out but the bet was not placed: the Card says so and offers the Loan's own exits. */
      kind: "failed";
      card: string;
      /** The Loan the bet was placed with (every kind has one): a Card can back several Loans, one after another. */
      loanNumber: bigint;
      owner: string;
      message: string;
    }
  | {
      kind: "order";
      card: string;
      loanNumber: bigint;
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
      loanNumber: bigint;
      owner: string;
      title: string;
      label: string;
      amount: bigint;
      bet: SimBet;
      /** The first time the market was seen with a result, as Unix seconds. */
      resolvedAt: bigint | null;
      result: "yes" | "no" | null;
    };

/** Where an earlier build remembered a bet, per Card. */
const LEGACY_KEY = (card: string) => `card-margin:prediction:${card}`;
const BIG = "$big:";

const replacer = (_: string, v: unknown) => (typeof v === "bigint" ? `${BIG}${v}` : v);
const reviver = (_: string, v: unknown) =>
  typeof v === "string" && v.startsWith(BIG) ? BigInt(v.slice(BIG.length)) : v;

export function encodeBet(bet: StoredBet): string {
  return JSON.stringify(bet, replacer);
}

export function decodeBet(text: string): StoredBet {
  const bet = JSON.parse(text, reviver) as StoredBet;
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
  } catch {
    // storage can be blocked; the bet is then not remembered
  }
}

/** When a bet was placed, unix seconds; a failed one has no time. */
const placedAt = (bet: StoredBet): bigint | undefined =>
  bet.kind === "order" ? bet.placedAt : bet.kind === "stand-in" ? bet.bet.placedAt : undefined;

/**
 * The bet placed with this Loan. One an earlier build remembered per Card is this Loan's only when it was placed after the Loan was
 * drawn (an older one belongs to an earlier Loan of the same Card, and one without a time is never given away); it then moves here.
 */
export function loadBet(
  ref: LoanRef,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage,
): StoredBet | undefined {
  try {
    const raw = storage.getItem(loanKey("prediction", ref));
    if (raw) return decodeBet(raw);
    const legacy = storage.getItem(LEGACY_KEY(ref.card));
    if (!legacy || ref.drawnAt === undefined) return undefined;
    const old = JSON.parse(legacy, reviver) as StoredBet;
    const at = placedAt(old);
    if (at === undefined || at < ref.drawnAt) return undefined;
    const bet = { ...old, loanNumber: ref.loanNumber } as StoredBet;
    saveBet(bet, storage);
    storage.removeItem(LEGACY_KEY(ref.card));
    return bet;
  } catch {
    return undefined;
  }
}

/** What every kind of bet shares for the screens: its question, its outcome, what was put in, when it closes, and whether it is a Yes. */
export function betSummary(bet: Exclude<StoredBet, { kind: "failed" }>): {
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

/** The position accounts that bets remembered in this browser point at, so a position is never given to two Cards. */
export function takenPositions(
  storage: Pick<Storage, "length" | "key" | "getItem"> = localStorage,
): Set<string> {
  const taken = new Set<string>();
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith("card-margin:prediction:")) continue;
      const bet = decodeBet(storage.getItem(key) ?? "");
      if (bet.kind === "order" && bet.positionPubkey) taken.add(bet.positionPubkey);
    }
  } catch {
    // unreadable storage: nothing is taken
  }
  return taken;
}
