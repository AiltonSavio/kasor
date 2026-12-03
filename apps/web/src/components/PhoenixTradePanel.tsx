import { phoenixLoanLines } from "@/lib/phoenixWords";
import type { SimulatedTrade } from "@/lib/trade";
import { Button } from "./Button";

export function PhoenixTradePanel(p: {
  trade: SimulatedTrade;
  owed?: bigint;
  balance?: bigint;
  canAct: boolean;
  busy: boolean;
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
