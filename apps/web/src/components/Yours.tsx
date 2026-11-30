import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import { cardPath } from "@/lib/routes";
import type { LoanItem } from "@/lib/useYours";
import { Button } from "./Button";

/** The Player's Cards that need a decision, found on chain so a reload never loses one. */
export function Yours({
  loans,
  held,
  busy,
  onOpen,
  onContinue,
  onReturn,
}: {
  loans: LoanItem[];
  held: Reveal[];
  busy: boolean;
  onOpen: (reveal: Reveal) => void;
  onContinue: (item: LoanItem) => void;
  onReturn: (item: LoanItem) => void;
}) {
  if (loans.length === 0 && held.length === 0) return null;
  return (
    <section id="yours" className="section">
      <ul className="risks">
        {loans.map((item) => (
          <li key={item.loan.address} className="tile your">
            <span className="your-name">{item.card.name}</span>
            {item.loan.state === "drawn" ? (
              <Button size="small" href={cardPath(item.card.address)}>
                Loan open
              </Button>
            ) : (
              <span className="your-actions">
                <span className="muted">Deposited, nothing owed</span>
                <Button
                  variant="primary"
                  size="small"
                  disabled={busy || !item.buyback?.available}
                  onClick={() => onContinue(item)}
                >
                  Continue
                </Button>
                <Button size="small" disabled={busy} onClick={() => onReturn(item)}>
                  Return the Card
                </Button>
              </span>
            )}
          </li>
        ))}
        {held.map((reveal) => (
          <li key={reveal.card.address} className="tile your">
            <span className="your-name">{reveal.card.name}</span>
            <span className="your-actions">
              <span className="muted">Buyback {formatUsdc(reveal.buyback)}</span>
              <Button size="small" disabled={busy} onClick={() => onOpen(reveal)}>
                Open
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
