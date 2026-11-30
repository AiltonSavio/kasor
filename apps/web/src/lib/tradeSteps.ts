import { formatUsdc } from "./money";
import type { SimulatedTrade } from "./trade";

const STEPS = [
  { key: "requested", reached: "Order sent", waiting: "Order not sent yet" },
  { key: "open", reached: "Filled", waiting: "Not filled yet" },
  { key: "closed", reached: "Closed", waiting: "Not closed yet" },
] as const;

/** The three steps of a trade as the Card shows them: a step not reached yet says so, so it never reads as the trade's state. */
export function tradeStepLabels(
  trade: Pick<SimulatedTrade, "status"> & Partial<Pick<SimulatedTrade, "entryPrice" | "exitPrice">>,
): { key: string; text: string; done: boolean; current: boolean }[] {
  const at = STEPS.findIndex((s) => s.key === trade.status);
  return STEPS.map((step, i) => {
    const done = i <= at;
    const price =
      step.key === "open" && trade.entryPrice !== undefined
        ? trade.entryPrice
        : step.key === "closed" && trade.exitPrice !== undefined
          ? trade.exitPrice
          : undefined;
    return {
      key: step.key,
      done,
      current: i === at,
      text: done ? `${step.reached}${price !== undefined ? ` at ${formatUsdc(price)}` : ""}` : step.waiting,
    };
  });
}
