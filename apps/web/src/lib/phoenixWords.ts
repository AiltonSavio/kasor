/** What the Player reads about Phoenix, the mainnet perps Venue. */
import { formatUsdc } from "./money";
import type { PhoenixAccountStatus } from "./phoenix";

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
