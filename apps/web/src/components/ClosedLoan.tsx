import { NETWORK } from "@/lib/config";
import { claimNote, exitMessage, exitTitle, type LoanExit, saleHow, saleShareLabel } from "@/lib/exit";
import type { ClosedScreen } from "@/lib/loanModel";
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

/** A Loan found closed, as the open Loan model's closed case reads it. */
export function ClosedLoan({
  card,
  screen,
  tail,
  venue,
  busy,
  onCollect,
  trade,
}: {
  card: string;
  screen: ClosedScreen;
  /** The Position's part of the receipt. */
  tail?: ReceiptTail;
  venue?: ShareVenue;
  busy: boolean;
  onCollect: () => void;
  trade?: React.ReactNode;
}) {
  const nameOf = useCardNames([{ card, name: screen.card.name }]);
  const { how, exit, principal, claimLeft } = screen;
  const { name, imageUrl } = screen.card;
  const claimable = screen.claim;
  const becameOurs = exit?.kind === "forfeited";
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
          receivedLabel: saleShareLabel(how.exit, claimLeft),
        }),
      );
      break;
    case "repaid":
      rows.push({ label: "You repaid", value: formatOwedCents(how.exit.paid) });
      if (principal !== undefined && how.exit.paid > principal)
        rows.push({ label: "Borrow fee", value: formatOwedCents(how.exit.paid - principal) });
      break;
    case "returned-free":
    case "forfeited":
    case "lost":
      note = exitMessage(how.exit, claimLeft);
      break;
    case "back":
      note = `You have ${nameOf(card, name)} back.`;
      break;
    case "sold-unread":
      note = screen.exitRead ? exitMessage(exit, claimLeft) : "Checking what happened to this Loan.";
      break;
    case "none":
      note = "This Card has no Loan: it was returned or sold.";
  }
  const devnet = NETWORK === "devnet";
  let shareFacts: ShareFacts | undefined;
  if (sale)
    shareFacts = closedFacts({
      cardName: name,
      principal: principal,
      end: { kind: "sold", price: sale.price, received: sale.toPlayer },
      venue,
      devnet,
    });
  else if (repaid)
    shareFacts = closedFacts({
      cardName: name,
      principal: principal,
      end: { kind: "repaid", repaid: repaid.paid },
      venue,
      devnet,
    });
  const share = claimNote(exit, claimLeft);
  const collected = claimable === 0n ? screen.collected : undefined;
  if (collected) {
    if (!sale) rows.push({ label: "Collected", value: formatUsdc(collected.amount) });
    else if (collected.amount > sale.toPlayer)
      rows.push({ label: "Collected in all", value: formatUsdc(collected.amount) });
  }
  return (
    <ClosedReceipt
      card={card}
      name={name}
      imageUrl={imageUrl}
      title={
        becameOurs ? exitTitle(exit) : screen.mine ? "Card returned" : sold ? "Card sold" : "No open Loan"
      }
      sold={sold}
      dim={becameOurs}
      soldFor={sale ? formatUsdc(sale.price) : undefined}
      how={sale ? saleHow(sale) : undefined}
      rows={rows}
      signature={exit?.signature}
      signatureLabel={collected && exit?.kind === "settled" ? "View sale" : undefined}
      payout={collected?.signature}
      network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
      what={exitWhat(exit)}
      tail={tail}
      actions={
        <>
          {claimable > 0n ? (
            <Button variant="primary" pending={busy} pendingLabel="Collecting" onClick={onCollect}>
              Collect {formatUsdc(claimable)}
            </Button>
          ) : null}
          <DoneButton href="/" secondary={claimable > 0n} />
          {shareFacts ? <ShareCardButton card={card} imageUrl={imageUrl} facts={shareFacts} /> : null}
        </>
      }
    >
      {note ? <p className="rcpt-note">{note}</p> : null}
      {share ? <p className="rcpt-note">{share}</p> : null}
      {trade}
    </ClosedReceipt>
  );
}
