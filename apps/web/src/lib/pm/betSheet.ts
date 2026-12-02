/** The smallest bet a wallet places with its own USDC. */
export const MIN_BET = 1_000_000n;
/** Without a balance to bet up to, the quick amounts go up to the largest of them. */
export const QUICK_TOP = 15_000_000n;

/** A key of the bet sheet's keypad: a digit, the decimal point, or delete. */
export type Key = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "back";

/** The most whole-dollar digits the amount takes. */
const MAX_WHOLE = 6;

/** The amount's text after one key: dollars and up to two cents digits, no leading zero, "0." for a bare point. */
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
  | { kind: "ok" };

/** Whether the sheet's amount can be bet now, and if not, what the Player needs first. */
export function betCheck({
  wallet,
  balance,
  amount,
  min,
}: {
  wallet: boolean;
  /** The wallet's USDC; undefined while it is read. */
  balance: bigint | undefined;
  amount: bigint | undefined;
  min: bigint;
}): BetCheck {
  if (!wallet) return { kind: "connect" };
  if (amount === undefined || amount === 0n) return { kind: "empty" };
  if (amount < min) return { kind: "under", min };
  if (balance === undefined) return { kind: "reading" };
  if (amount > balance) return { kind: "short", by: amount - balance };
  return { kind: "ok" };
}
