import type { SimBet } from "./sim";
import type { BetState, Position } from "./state";

const MICRO = 1_000_000n;

export type BetFiguresRead = {
  entryPriceUsd: bigint | null;
  markPriceUsd: bigint | null;
  valueUsd: bigint | null;
  /** Profit or loss in USD micro-units, null while it is not known. */
  pnlUsd: bigint | null;
  /** What the bet pays if it wins: a dollar a contract. */
  paysIfRightUsd: bigint | null;
};

type Stored =
  | {
      kind: "stand-in";
      bet: Pick<SimBet, "isYes" | "priceUsd" | "contractsMicro" | "costMicro" | "feeMicro">;
    }
  | { kind: "order"; amount: bigint; contractsMicro: bigint | null }
  | { kind: "failed" };

/**
 * The numbers under the live Card's big figure. On the real route they are the API's own (average price, mark price, value, profit);
 * in the sandbox they are worked from the real market's price now. A win is the payout less what was paid, a loss is minus what was
 * paid, a cancelled market is zero; while the order has not filled nothing is claimed.
 */
export function computeFigures(input: {
  stored: Stored;
  state: BetState;
  position?: Position;
  /** The market's price now, per side, in the sandbox. */
  live?: { yes: bigint | null; no: bigint | null };
}): BetFiguresRead {
  const { stored, state, position, live } = input;
  const none: BetFiguresRead = {
    entryPriceUsd: null,
    markPriceUsd: null,
    valueUsd: null,
    pnlUsd: null,
    paysIfRightUsd: null,
  };
  if (stored.kind === "failed") return none;
  const settled = (spent: bigint | null): bigint | null => {
    if (state.kind === "won") return spent === null ? null : state.payoutMicro - spent;
    if (state.kind === "lost") return spent === null ? null : -spent;
    if (state.kind === "cancelled") return 0n;
    return null;
  };
  if (stored.kind === "stand-in") {
    const { bet } = stored;
    const spent = bet.costMicro + bet.feeMicro;
    const filled = state.kind !== "placing" && state.kind !== "unfilled" && state.kind !== "failed";
    const mark = live ? (bet.isYes ? live.yes : live.no) : null;
    const value = filled && mark !== null ? (bet.contractsMicro * mark) / MICRO : null;
    const open = state.kind === "open" || state.kind === "partly-filled" || state.kind === "awaiting-result";
    return {
      entryPriceUsd: bet.priceUsd,
      markPriceUsd: filled ? mark : null,
      valueUsd: value,
      pnlUsd: open ? (value === null ? null : value - spent) : settled(spent),
      paysIfRightUsd: bet.contractsMicro,
    };
  }
  const contracts =
    position && position.contractsMicro > 0n ? position.contractsMicro : stored.contractsMicro;
  const open = state.kind === "open" || state.kind === "partly-filled" || state.kind === "awaiting-result";
  const spent = position?.costUsd ?? null;
  return {
    entryPriceUsd: position?.avgPriceUsd ?? null,
    markPriceUsd: position?.markPriceUsd ?? null,
    valueUsd: position?.valueUsd ?? null,
    pnlUsd: open
      ? (position?.pnlUsd ??
        (position?.valueUsd != null && spent !== null ? position.valueUsd - spent : null))
      : settled(spent),
    paysIfRightUsd: contracts,
  };
}
