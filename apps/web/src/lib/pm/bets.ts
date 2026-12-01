import { formatAmount } from "../amount";
import { pmGapSecondsFor } from "../predict/switches";
import type { Order } from "./client";
import type { Market, Network, PmPick } from "./market";

const QUICK_DOLLARS = [5n, 10n, 15n] as const;

export type QuickBet = { label: string; amount: bigint; disabled: boolean; selected: boolean };

/** The $5, $10, $15 and Max buttons: each sets its exact amount, and is off when the amount is outside what the Card (or wallet) allows. Max is the top of the range. */
export function quickBets(
  range: { min: bigint; max: bigint } | undefined,
  current: bigint | undefined,
): QuickBet[] {
  const fixed = QUICK_DOLLARS.map((dollars) => ({
    label: `$${formatAmount(dollars * 1_000_000n)}`,
    amount: dollars * 1_000_000n,
  }));
  return [...fixed, { label: "Max", amount: range?.max ?? 0n }].map((q) => ({
    ...q,
    disabled: !range || q.amount < range.min || q.amount > range.max,
    selected: q.amount > 0n && current === q.amount,
  }));
}

/** Whether a Loan offers this market: on mainnet only when the market closes at least the gap before the Deadline. */
export function offeredOnLoan(
  market: Pick<Market, "end">,
  deadline: bigint | undefined,
  network: Network,
): boolean {
  if (deadline === undefined || network !== "mainnet") return true;
  return BigInt(market.end) + pmGapSecondsFor(network) <= deadline;
}

/** Time left to close in a short figure: "1d 2h", "3h 12m", "2m 05s", "45s", then "Closed". */
export function closesCountdown(end: number, now: number): string {
  const left = Math.floor(end - now);
  if (left <= 0) return "Closed";
  const days = Math.floor(left / 86400);
  const hours = Math.floor((left % 86400) / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  const seconds = left % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

/** The order that spends `amount` of the owner's USDC (a Loan's, or the wallet's own) on the pick. */
export const buyOrder = (owner: string, pick: PmPick, amount: bigint): Order => ({
  kind: "buy",
  market: pick.market,
  side: pick.side,
  owner,
  amount: Number(amount),
  minimum: pick.minimum,
});

export type DirectBetDeps<Signed> = {
  sign: (order: Order) => Promise<Signed>;
  send: (signed: Signed) => Promise<string>;
  maybeLanded?: (error: unknown) => boolean;
};

/** A wallet's bet with its own USDC on a market, with no Card or Loan: the order is built for the wallet, signed once and confirmed. */
export async function placeDirectBet<Signed>(
  owner: string,
  pick: PmPick,
  amount: bigint,
  deps: DirectBetDeps<Signed>,
): Promise<{ placed: true; signature: string } | { placed: false; maybe: boolean }> {
  try {
    const signature = await deps.send(await deps.sign(buyOrder(owner, pick, amount)));
    return { placed: true, signature };
  } catch (e) {
    return { placed: false, maybe: deps.maybeLanded?.(e) ?? false };
  }
}
