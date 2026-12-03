import type { Side } from "./borrow";

export type PositionState = "profit" | "loss" | "flat";

const CENT = 10_000n;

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

export function glowClass(state: PositionState | undefined): string {
  return state === "profit" ? "glow-profit" : state === "loss" ? "glow-loss" : "";
}

export function pnlText(pnl: bigint): {
  word: "Profit" | "Loss" | "Profit or loss";
  amount: string;
  state: PositionState;
} {
  const state = positionState(pnl);
  const negative = pnl < 0n;
  const amount = cents(negative ? -pnl : pnl);
  if (state === "flat") return { word: "Profit or loss", amount: cents(0n), state };
  return { word: negative ? "Loss" : "Profit", amount: `${negative ? "−" : "+"}${amount}`, state };
}

export function positionWord(side: Side, leverage: number): string {
  return `${side === "long" ? "Long" : "Short"} ${leverage}x`;
}
