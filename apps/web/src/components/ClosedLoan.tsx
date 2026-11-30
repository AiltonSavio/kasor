import { NETWORK } from "@/lib/config";
import { claimNote, exitMessage, exitTitle, type LoanExit, saleHow, saleShareLabel } from "@/lib/exit";
import { formatExact, formatOwedCents, formatUsdc } from "@/lib/money";
import { WALLET_TRANSFER_TAG } from "@/lib/simulated";
import { useCardNames } from "@/lib/useCardNames";
import { Button } from "./Button";
import { Check } from "./Pending";
import { ClosedReceipt, DoneButton, type ReceiptTail, type Row, TransactionRow } from "./Receipt";
import { saleRows } from "./SoldView";

/** What the transaction that closed the Loan is, in the words of its link. */
function exitWhat(exit: LoanExit | undefined): string {
  if (exit?.kind === "settled") return "sale";
  if (exit?.kind === "reclaimed") return "repayment";
  return "closing of the Loan";
}

/**
 * A Card with no open Loan: how its last Loan ended, from the chain's own event (a sale after the Deadline or the Player's
 * give-up, a repayment, or the Card becoming ours), with Collect when a share is waiting.
 */
export function ClosedLoan(p: {
  card: string;
  name: string;
  imageUrl?: string;
  /** What was drawn, when this browser remembers the trade: the repayment's part above it is the borrow fee. */
  principal?: bigint;
  /** The viewer's wallet holds the Card. */
  mine: boolean;
  /** This browser remembers an order for the Card, which means a Loan existed here. */
  hadTrade: boolean;
  exit: LoanExit | undefined;
  exitRead: boolean;
  /** The closed trade or bet, inside the panel. */
  steps?: ReceiptTail;
  error?: string;
  claimable: bigint;
  /** What the Claim account holds for this Player now; undefined while unread, when the sentence keeps to what the sale showed. */
  claimLeft?: bigint;
  /** What the Player has just collected, acknowledged where the button was. */
  collected?: bigint;
  /** The Collect just made from this screen. */
  collectSignature?: string;
  busy: boolean;
  onCollect: () => void;
}) {
  const nameOf = useCardNames([{ card: p.card, name: p.name }]);
  const becameOurs = p.exit?.kind === "forfeited";
  const sold = !p.mine && !becameOurs && (p.hadTrade || p.exit?.kind === "settled");
  const sale = sold && p.exitRead && p.exit?.kind === "settled" ? p.exit : undefined;
  const rows: Row[] = [];
  let note: string | undefined;
  if (sale) {
    rows.push(
      ...saleRows({
        price: sale.price,
        received: sale.toPlayer,
        receivedLabel: saleShareLabel(sale, p.claimLeft),
      }),
    );
  } else if (p.exit?.kind === "reclaimed" && p.exitRead && p.mine) {
    if (p.exit.paid > 0n) {
      rows.push({ label: "You repaid", value: formatOwedCents(p.exit.paid) });
      if (p.principal !== undefined && p.exit.paid > p.principal)
        rows.push({ label: "Borrow fee", value: formatOwedCents(p.exit.paid - p.principal) });
    } else {
      note = exitMessage(p.exit, p.claimLeft);
    }
  } else if (becameOurs && p.exitRead) {
    note = exitMessage(p.exit, p.claimLeft);
  } else if (p.mine) {
    note = `You have ${nameOf(p.card, p.name)} back.`;
  } else if (sold) {
    note = p.exitRead ? exitMessage(p.exit, p.claimLeft) : "Checking what happened to this Loan.";
  } else {
    note = "This Card has no Loan: it was returned or sold.";
  }
  const share = claimNote(p.exit, p.claimLeft);
  return (
    <ClosedReceipt
      card={p.card}
      name={p.name}
      imageUrl={p.imageUrl}
      title={becameOurs ? exitTitle(p.exit) : p.mine ? "Card returned" : sold ? "Card sold" : "No open Loan"}
      dim={sold || becameOurs}
      soldFor={sale ? formatUsdc(sale.price) : undefined}
      how={sale ? saleHow(sale) : undefined}
      rows={rows}
      signature={p.exit?.signature}
      network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
      what={exitWhat(p.exit)}
      tail={p.steps}
      actions={
        <>
          {p.claimable > 0n ? (
            <Button variant="primary" disabled={p.busy} onClick={p.onCollect}>
              Collect {formatUsdc(p.claimable)}
            </Button>
          ) : null}
          <DoneButton href="/" secondary={p.claimable > 0n} />
        </>
      }
    >
      {note ? <p className="rcpt-note">{note}</p> : null}
      {share ? <p className="rcpt-note">{share}</p> : null}
      {p.collected !== undefined && p.claimable === 0n ? (
        <>
          <p className="collected" role="status">
            <Check /> Collected {formatUsdc(p.collected)}. It is in your wallet.
          </p>
          <TransactionRow
            signature={p.collectSignature}
            network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
            what="collection"
            label="View collection"
          />
          <p className="paid-line">
            <span className="paid-tag">{WALLET_TRANSFER_TAG}</span>
            <span className="confirm-exact">{formatExact(p.collected)}</span>
          </p>
        </>
      ) : null}
      {p.error ? (
        <p className="error" role="alert">
          {p.error}
        </p>
      ) : null}
    </ClosedReceipt>
  );
}
