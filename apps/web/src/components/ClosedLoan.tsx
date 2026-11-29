import Link from "next/link";
import { niceName } from "@/lib/cardName";
import { NETWORK } from "@/lib/config";
import { claimNote, exitMessage, exitTitle, type LoanExit, saleLead, saleShareLabel } from "@/lib/exit";
import { formatExact, formatUsdc } from "@/lib/money";
import { WALLET_TRANSFER_TAG } from "@/lib/simulated";
import { CardImage } from "./CardImage";
import { ExplorerLink } from "./ExplorerLink";
import { Check } from "./Pending";
import { SaleSplitList } from "./SoldView";
import { Stage } from "./Stage";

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
  /** The viewer's wallet holds the Card. */
  mine: boolean;
  /** This browser remembers an order for the Card, which means a Loan existed here. */
  hadTrade: boolean;
  exit: LoanExit | undefined;
  exitRead: boolean;
  steps?: React.ReactNode;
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
  const becameOurs = p.exit?.kind === "forfeited";
  const sold = !p.mine && !becameOurs && (p.hadTrade || p.exit?.kind === "settled");
  const link = (
    <ExplorerLink
      signature={p.exit?.signature}
      network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
      what={exitWhat(p.exit)}
    />
  );
  // A sale states its whole split: the price, the Loan it repaid with the fee, and the Player's part and where it went.
  const sale = sold && p.exitRead && p.exit?.kind === "settled" ? p.exit : undefined;
  return (
    <main className="screen">
      <Stage back badge={null}>
        <CardImage card={p.card} url={p.imageUrl} name={p.name} dim={sold || becameOurs} />
      </Stage>
      <div className="below center">
        <h1 className="title">
          {becameOurs ? exitTitle(p.exit) : p.mine ? "Card returned" : sold ? "Card sold" : "No open Loan"}
        </h1>
        {sale ? (
          <>
            <p className="subtitle">{saleLead(sale)}</p>
            <SaleSplitList
              price={sale.price}
              received={sale.toPlayer}
              receivedLabel={saleShareLabel(sale, p.claimLeft)}
              link={link}
            />
          </>
        ) : (
          <p className="subtitle">
            {becameOurs
              ? p.exitRead && exitMessage(p.exit, p.claimLeft)
              : p.mine
                ? p.exitRead && p.exit?.kind === "reclaimed"
                  ? exitMessage(p.exit, p.claimLeft)
                  : `You have ${niceName(p.name)} back.`
                : sold
                  ? p.exitRead
                    ? exitMessage(p.exit, p.claimLeft)
                    : "Checking what happened to this Loan."
                  : "This Card has no Loan: it was returned or sold."}{" "}
            {link}
          </p>
        )}
        {claimNote(p.exit, p.claimLeft) ? <p className="muted">{claimNote(p.exit, p.claimLeft)}</p> : null}
        {p.collected !== undefined && p.claimable === 0n ? (
          <>
            <p className="collected" role="status">
              <Check /> Collected {formatUsdc(p.collected)}. It is in your wallet.{" "}
              <ExplorerLink
                signature={p.collectSignature}
                network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
                what="collection"
              />
            </p>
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
        {p.steps}
      </div>
      <div className="actions">
        {p.claimable > 0n ? (
          <button type="button" className="btn primary" disabled={p.busy} onClick={p.onCollect}>
            Collect {formatUsdc(p.claimable)}
          </button>
        ) : null}
        <Link className={p.claimable > 0n ? "btn secondary" : "btn primary"} href="/">
          Done
        </Link>
      </div>
    </main>
  );
}
