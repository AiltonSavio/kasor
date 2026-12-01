import { formatUsdc } from "@/lib/money";
import { phoenixLoanLines } from "@/lib/phoenixWords";
import { isFilled, type SimulatedTrade } from "@/lib/trade";
import { Button } from "./Button";

/**
 * A real Phoenix trade on the Loan (ticket 69): what became of it in one sentence, Close trade while it is open, and a way to
 * move its USDC to the wallet when some is still on Phoenix. Nothing for a practice trade.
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
  onClose: () => void;
}) {
  const lines = phoenixLoanLines(p.trade, { owed: p.owed, balance: p.balance });
  if (!lines) return null;
  const open = p.trade.status === "open" && isFilled(p.trade);
  return (
    <section className="phoenix-trade" aria-label="Your trade on Phoenix">
      <p className="phoenix-trade-text">{lines.text}</p>
      {p.canAct && open ? (
        <Button variant="secondary" disabled={p.busy} onClick={p.onClose}>
          Close trade
        </Button>
      ) : null}
      {p.canAct && lines.move !== undefined ? (
        <Button variant="secondary" disabled={p.busy} onClick={p.onClose}>
          Move {formatUsdc(lines.move)} to your wallet
        </Button>
      ) : null}
    </section>
  );
}
