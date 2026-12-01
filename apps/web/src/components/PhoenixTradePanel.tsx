import { phoenixLoanLines } from "@/lib/phoenixWords";
import type { SimulatedTrade } from "@/lib/trade";
import { Button } from "./Button";

/**
 * A real Phoenix trade on the Loan (ticket 69): what became of it in one sentence, and the one thing the Player can do with it
 * (Close trade, or move its USDC to the wallet). Nothing for a practice trade.
 */
export function PhoenixTradePanel(p: {
  trade: SimulatedTrade;
  /** The open Loan's balance; undefined once the Loan has closed. */
  owed?: bigint;
  /** The wallet's USDC, when read. */
  balance?: bigint;
  /** The viewer is the wallet that holds the trade. */
  canAct: boolean;
  busy: boolean;
  /** Close trade, or the move of its USDC: one run, which resumes where the trade stands. */
  onAct: () => void;
}) {
  const lines = phoenixLoanLines(p.trade, { owed: p.owed, balance: p.balance });
  if (!lines) return null;
  return (
    <section className="phoenix-trade" aria-label="Your trade on Phoenix">
      <p className="phoenix-trade-text">{lines.text}</p>
      {p.canAct && lines.action ? (
        <Button variant="secondary" disabled={p.busy} onClick={p.onAct}>
          {lines.action}
        </Button>
      ) : null}
    </section>
  );
}
