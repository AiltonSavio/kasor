export const MIN_BET = 1_000_000n;
export const QUICK_TOP = 15_000_000n;

export type Key = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "back";

const MAX_WHOLE = 6;

export function pressKey(text: string, key: string): string {
  if (key === "back") return text.slice(0, -1);
  const [whole = "", cents] = text.split(".");
  if (key === ".") return cents !== undefined ? text : `${whole || "0"}.`;
  if (!/^\d$/.test(key)) return text;
  if (cents !== undefined) return cents.length >= 2 ? text : `${text}${key}`;
  if (whole.length >= MAX_WHOLE) return text;
  return whole === "0" ? key : `${whole}${key}`;
}

export type BetCheck =
  | { kind: "connect" }
  | { kind: "empty" }
  | { kind: "under"; min: bigint }
  | { kind: "reading" }
  | { kind: "short"; by: bigint }
  | { kind: "over"; max: bigint }
  | { kind: "ok" };

export function betCheck({
  wallet,
  balance,
  amount,
  min,
  lends,
}: {
  wallet: boolean;
  balance: bigint | undefined;
  amount: bigint | undefined;
  min: bigint;
  /** What the Card paying for the bet can borrow; the wallet's balance does not matter then. */
  lends?: { min: bigint; max: bigint };
}): BetCheck {
  if (!wallet) return { kind: "connect" };
  if (amount === undefined || amount === 0n) return { kind: "empty" };
  if (lends) {
    const least = lends.min > min ? lends.min : min;
    if (amount < least) return { kind: "under", min: least };
    return amount > lends.max ? { kind: "over", max: lends.max } : { kind: "ok" };
  }
  if (amount < min) return { kind: "under", min };
  if (balance === undefined) return { kind: "reading" };
  if (amount > balance) return { kind: "short", by: amount - balance };
  return { kind: "ok" };
}
