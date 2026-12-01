/** What the Player reads about Phoenix, the mainnet perps Venue. */
import { formatOwed, formatUsdc } from "./money";
import type { PhoenixAccountStatus } from "./phoenix";
import type { SimulatedTrade } from "./trade";

/** Rent of a Phoenix trader account at 32 positions (1,520 bytes) on mainnet, read 2026-11-30 (`solana rent 1520`). */
export const PHOENIX_ACCOUNT_RENT_LAMPORTS = 8_371_840n;
const LAMPORTS_PER_SOL = 1_000_000_000n;

/** The ticket's note under a mainnet trade; `solPrice` in USD micro-units. */
export function phoenixTicketNote(input: { status?: PhoenixAccountStatus; solPrice?: bigint }): {
  title?: string;
  text: string;
} {
  const base = "Your trade runs on Phoenix.";
  if (input.status !== "missing") return { text: base };
  const dollars =
    input.solPrice === undefined
      ? ""
      : ` (about ${formatUsdc((PHOENIX_ACCOUNT_RENT_LAMPORTS * input.solPrice) / LAMPORTS_PER_SOL)})`;
  return {
    title: "First trade on Phoenix.",
    text: `${base} The first time, Phoenix needs a trading account for your wallet: a one-time 0.0084 SOL${dollars}. It stays in that account, and Phoenix has no way to give it back today. You won't pay it again.`,
  };
}

/** Under the repay date while a real trade is open: the trade is not part of the Loan, so the Card's sale leaves it alone. */
export const TRADE_STAYS_LINE =
  "If the Loan is not repaid by then and the Card is sold, your trade stays open on Phoenix and stays yours.";

/**
 * What the Loan says about a real Phoenix trade (ticket 69), with `move` when some of the trade's USDC is still on Phoenix and
 * can be moved to the wallet. `owed` is the open Loan's balance (none once the Loan has closed), `balance` the wallet's USDC
 * when read. Undefined for practice.
 */
export function phoenixLoanLines(
  trade: SimulatedTrade,
  wallet: { owed?: bigint; balance?: bigint },
): { text: string; move?: bigint } | undefined {
  const phoenix = trade.phoenix;
  if (trade.simulated || !phoenix) return undefined;
  if (trade.status !== "closed") {
    return {
      text:
        wallet.owed === undefined
          ? "Your trade is still open on Phoenix, and it is yours."
          : TRADE_STAYS_LINE,
    };
  }
  const left = phoenix.left === undefined ? 0n : BigInt(phoenix.left);
  const move = left > 0n ? { move: left } : {};
  if (phoenix.liquidated) {
    const at =
      trade.exitPrice === undefined ? "" : ` when ${trade.market} reached ${formatUsdc(trade.exitPrice)}`;
    return { text: `Phoenix liquidated your trade${at}: the position is gone.`, ...move };
  }
  if (left > 0n)
    return { text: `Your trade is closed. ${formatUsdc(left)} of it is still on Phoenix.`, move: left };
  if (phoenix.returned === undefined) return { text: "Your trade is closed on Phoenix." };
  const back = `${formatUsdc(BigInt(phoenix.returned))} came back to your wallet.`;
  if (wallet.owed === undefined || wallet.balance === undefined || wallet.balance >= wallet.owed)
    return { text: back };
  return {
    text: `${back} Repaying needs ${formatOwed(wallet.owed)}: add ${formatOwed(wallet.owed - wallet.balance)} of USDC, or sell the Card.`,
  };
}
