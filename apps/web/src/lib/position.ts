import type { Side } from "./borrow";

export type PositionState = "profit" | "loss" | "flat";

/** One cent, in USDC base units: a position within it of flat is neither profit nor loss. */
const CENT = 10_000n;

/** Dollars and cents, always two decimals, from USDC base units (rounded half up): profit and loss read in cents. */
export function cents(units: bigint): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const total = (abs + 5_000n) / 10_000n;
  const whole = (total / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${whole}.${(total % 100n).toString().padStart(2, "0")}`;
}

export function positionState(pnl: bigint): PositionState {
  if (pnl > CENT) return "profit";
  if (pnl < -CENT) return "loss";
  return "flat";
}

/** The glow around a Card's slab: green in profit, red at a loss, none otherwise. */
export function glowClass(state: PositionState | undefined): string {
  return state === "profit" ? "glow-profit" : state === "loss" ? "glow-loss" : "";
}

/** The word and the signed amount, so profit and loss read without colour: "Profit +$8.40", "Loss −$3.10". */
export function pnlText(pnl: bigint): {
  word: "Profit" | "Loss" | "Profit or loss";
  amount: string;
  state: PositionState;
} {
  const state = positionState(pnl);
  const negative = pnl < 0n;
  const amount = cents(negative ? -pnl : pnl);
  // Within a cent of flat it is neither: no sign, no colour, and no claim of a gain.
  if (state === "flat") return { word: "Profit or loss", amount: cents(0n), state };
  return { word: negative ? "Loss" : "Profit", amount: `${negative ? "−" : "+"}${amount}`, state };
}

export function positionWord(side: Side, leverage: number): string {
  return `${side === "long" ? "Long" : "Short"} ${leverage}x`;
}
