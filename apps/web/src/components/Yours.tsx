import Link from "next/link";
import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import type { LoanItem } from "@/lib/useYours";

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
      <h2 className="h2">Your Cards</h2>
      <ul className="risks">
        {loans.map((item) => (
          <li key={item.loan.address} className="tile your">
            <span className="your-name">{item.card.name}</span>
            {item.loan.state === "drawn" ? (
              <Link className="btn secondary small" href={`/loan/${item.card.address}`}>
                Loan open
              </Link>
            ) : (
              <span className="your-actions">
                <span className="muted">Deposited, nothing owed</span>
                <button
                  type="button"
                  className="btn primary small"
                  disabled={busy || !item.buyback?.available}
                  onClick={() => onContinue(item)}
                >
                  Continue
                </button>
                <button
                  type="button"
                  className="btn secondary small"
                  disabled={busy}
                  onClick={() => onReturn(item)}
                >
                  Return the Card
                </button>
              </span>
            )}
          </li>
        ))}
        {held.map((reveal) => (
          <li key={reveal.card.address} className="tile your">
            <span className="your-name">{reveal.card.name}</span>
            <span className="your-actions">
              <span className="muted">Buyback {formatUsdc(reveal.buyback)}</span>
              <button
                type="button"
                className="btn secondary small"
                disabled={busy}
                onClick={() => onOpen(reveal)}
              >
                Open
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
