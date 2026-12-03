import { formatOwed, formatUsdc } from "./money";
import type { PhoenixAccountStatus } from "./phoenix";
import type { SimulatedTrade } from "./trade";

export const PHOENIX_ACCOUNT_RENT_LAMPORTS = 8_371_840n;
const LAMPORTS_PER_SOL = 1_000_000_000n;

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

export const TRADE_STAYS_LINE =
  "If the Loan is not repaid by then and the Card is sold, your trade stays open on Phoenix and stays yours.";

export function phoenixLoanLines(
  trade: SimulatedTrade,
  wallet: { owed?: bigint; balance?: bigint },
): { text: string; action?: string } | undefined {
  const phoenix = trade.phoenix;
  if (trade.simulated || !phoenix) return undefined;
  if (trade.status !== "closed") {
    const text =
      wallet.owed === undefined ? "Your trade is still open on Phoenix, and it is yours." : TRADE_STAYS_LINE;
    return trade.status === "open" ? { text, action: "Close trade" } : { text };
  }
  const left = phoenix.left === undefined ? 0n : BigInt(phoenix.left);
  const moveLeft = left > 0n ? { action: `Move ${formatUsdc(left)} to your wallet` } : {};
  if (phoenix.liquidated) {
    const at =
      trade.exitPrice === undefined ? "" : ` when ${trade.market} reached ${formatUsdc(trade.exitPrice)}`;
    return { text: `Phoenix liquidated your position${at}, so there is nothing left to close.`, ...moveLeft };
  }
  if (phoenix.sent) {
    return {
      text: "Your trade is closed. Its USDC may already be in your wallet: check it before moving it again.",
      action: "Move it to your wallet",
    };
  }
  if (left > 0n)
    return { text: `Your trade is closed. ${formatUsdc(left)} of it is still on Phoenix.`, ...moveLeft };
  if (phoenix.returned === undefined) {
    return phoenix.close
      ? { text: "Your trade is closed. Its USDC is still on Phoenix.", action: "Move it to your wallet" }
      : { text: "Your trade is closed on Phoenix." };
  }
  const back = `${formatUsdc(BigInt(phoenix.returned))} came back to your wallet.`;
  if (wallet.owed === undefined || wallet.balance === undefined || wallet.balance >= wallet.owed)
    return { text: back };
  return {
    text: `${back} Repaying needs ${formatOwed(wallet.owed)}: add ${formatOwed(wallet.owed - wallet.balance)} of USDC, or sell the Card.`,
  };
}
