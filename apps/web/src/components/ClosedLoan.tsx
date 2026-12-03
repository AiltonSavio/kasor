import { NETWORK } from "@/lib/config";
import { claimNote, exitMessage, exitTitle, type LoanExit, saleHow, saleShareLabel } from "@/lib/exit";
import { closedHow } from "@/lib/loanModel";
import { formatOwedCents, formatUsdc } from "@/lib/money";
import { closedFacts, type ShareFacts, type ShareVenue } from "@/lib/shareCard";
import { useCardNames } from "@/lib/useCardNames";
import { Button } from "./Button";
import { ClosedReceipt, DoneButton, type ReceiptTail, type Row } from "./Receipt";
import { ShareCardButton } from "./ShareCardButton";
import { saleRows } from "./SoldView";

function exitWhat(exit: LoanExit | undefined): string {
  if (exit?.kind === "settled") return "sale";
  if (exit?.kind === "reclaimed") return "repayment";
  return "closing of the Loan";
}

export function ClosedLoan(p: {
  card: string;
  name: string;
  imageUrl?: string;
  principal?: bigint;
  mine: boolean;
  hadTrade: boolean;
  exit: LoanExit | undefined;
  exitRead: boolean;
  steps?: ReceiptTail;
  venue?: ShareVenue;
  error?: string;
  claimable: bigint;
  claimLeft?: bigint;
  collected?: bigint;
  collectSignature?: string;
  busy: boolean;
  onCollect: () => void;
  trade?: React.ReactNode;
}) {
  const nameOf = useCardNames([{ card: p.card, name: p.name }]);
  const how = closedHow({ mine: p.mine, hadPosition: p.hadTrade, exit: p.exit, exitRead: p.exitRead });
  const becameOurs = p.exit?.kind === "forfeited";
  const sold = how.kind === "sold" || how.kind === "sold-unread";
  const sale = how.kind === "sold" ? how.exit : undefined;
  const repaid = how.kind === "repaid" ? how.exit : undefined;
  const rows: Row[] = [];
  let note: string | undefined;
  switch (how.kind) {
    case "sold":
      rows.push(
        ...saleRows({
          price: how.exit.price,
          received: how.exit.toPlayer,
          receivedLabel: saleShareLabel(how.exit, p.claimLeft),
        }),
      );
      break;
    case "repaid":
      rows.push({ label: "You repaid", value: formatOwedCents(how.exit.paid) });
      if (p.principal !== undefined && how.exit.paid > p.principal)
        rows.push({ label: "Borrow fee", value: formatOwedCents(how.exit.paid - p.principal) });
      break;
    case "returned-free":
    case "forfeited":
      note = exitMessage(how.exit, p.claimLeft);
      break;
    case "back":
      note = `You have ${nameOf(p.card, p.name)} back.`;
      break;
    case "sold-unread":
      note = p.exitRead ? exitMessage(p.exit, p.claimLeft) : "Checking what happened to this Loan.";
      break;
    case "none":
      note = "This Card has no Loan: it was returned or sold.";
  }
  const devnet = NETWORK === "devnet";
  let shareFacts: ShareFacts | undefined;
  if (sale)
    shareFacts = closedFacts({
      cardName: p.name,
      principal: p.principal,
      end: { kind: "sold", price: sale.price, received: sale.toPlayer },
      venue: p.venue,
      devnet,
    });
  else if (repaid)
    shareFacts = closedFacts({
      cardName: p.name,
      principal: p.principal,
      end: { kind: "repaid", repaid: repaid.paid },
      venue: p.venue,
      devnet,
    });
  const share = claimNote(p.exit, p.claimLeft);
  const collectedHere = p.collected !== undefined && p.claimable === 0n && p.collectSignature !== undefined;
  if (collectedHere && p.collected !== undefined) {
    if (!sale) rows.push({ label: "Collected", value: formatUsdc(p.collected) });
    else if (p.collected > sale.toPlayer)
      rows.push({ label: "Collected in all", value: formatUsdc(p.collected) });
  }
  return (
    <ClosedReceipt
      card={p.card}
      name={p.name}
      imageUrl={p.imageUrl}
      title={becameOurs ? exitTitle(p.exit) : p.mine ? "Card returned" : sold ? "Card sold" : "No open Loan"}
      sold={sold}
      dim={becameOurs}
      soldFor={sale ? formatUsdc(sale.price) : undefined}
      how={sale ? saleHow(sale) : undefined}
      rows={rows}
      signature={p.exit?.signature}
      signatureLabel={collectedHere && p.exit?.kind === "settled" ? "View sale" : undefined}
      payout={collectedHere ? p.collectSignature : undefined}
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
          {shareFacts ? <ShareCardButton card={p.card} imageUrl={p.imageUrl} facts={shareFacts} /> : null}
        </>
      }
    >
      {note ? <p className="rcpt-note">{note}</p> : null}
      {share ? <p className="rcpt-note">{share}</p> : null}
      {p.trade}
      {p.error ? (
        <p className="error" role="alert">
          {p.error}
        </p>
      ) : null}
    </ClosedReceipt>
  );
}
