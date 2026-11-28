import { formatDeadline } from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import { formatCountdown } from "@/lib/live";
import { formatUsdc } from "@/lib/money";
import { betOutcome } from "@/lib/predict/outcome";
import { betSummary, type StoredBet } from "@/lib/predict/store";
import { formatCents, formatContracts } from "@/lib/predict/view";
import { describeBet } from "@/lib/predict/words";
import type { BetRead } from "@/lib/predictRun";
import { SIMULATED_POSITION_NOTE, SIMULATED_TAG } from "@/lib/simulated";
import { BigNumber } from "./BigNumber";
import { ExplorerLink } from "./ExplorerLink";
import { Info } from "./Info";
import { Pill } from "./Pill";
import { Tile } from "./Tile";

const cents = (price: bigint | null) => (price === null ? "—" : formatCents(price));

/** A bet whose market has settled shows its result only: no live price and no payout that depends on the result. */
const isResolved = (state: BetRead["state"]) =>
  state.kind === "won" || state.kind === "lost" || state.kind === "cancelled";

/** The sandbox's bets are simulated; a bet placed through the venue is not. */
export const isSimulated = (bet: StoredBet) => bet.kind === "stand-in";

/** The small tag that marks a simulated position, with what that means behind its info button. */
export function SimulatedTag() {
  return (
    <>
      <span className="sim-tag">{SIMULATED_TAG}</span>
      <Info label="what simulated means">{SIMULATED_POSITION_NOTE}</Info>
    </>
  );
}

/**
 * A bet's own facts, the same wherever the bet is shown (on its Card while the Loan is open, and on its own screen after):
 * the profit or loss, where it stands in a sentence, the outcome the Player chose in their own words, and the figures.
 */
export function BetPanel({
  bet,
  read,
  now,
  loanOpen,
}: {
  bet: StoredBet;
  read: BetRead;
  now: bigint;
  /** The Loan the bet was placed with is still open: the words may speak of repaying it. */
  loanOpen: boolean;
}) {
  const words = describeBet(read.state, read.figures.pnlUsd, { simulated: isSimulated(bet), loanOpen });
  const summary = bet.kind === "failed" ? undefined : betSummary(bet);
  const outcome = bet.kind === "failed" ? undefined : betOutcome(bet);
  const f = read.figures;
  /** Only a bet placed through the API has a transaction of its own; a sandbox stand-in has none, so no link is shown for it. */
  const betSignature = bet.kind === "order" && bet.signature !== "" ? bet.signature : undefined;
  return (
    <>
      {words.big ? (
        <BigNumber label={words.big.label} value={words.big.text} tone={words.big.tone} />
      ) : (
        <BigNumber label={words.label} value="—" />
      )}
      <p className="bet-state" aria-live="polite">
        <strong>{words.label}.</strong> {bet.kind === "failed" ? bet.message : words.line}
      </p>

      {summary && outcome ? (
        <div className="perp-tags">
          <Pill tone={outcome.tone}>{outcome.label}</Pill>
          <span className="bet-title">{summary.title}</span>
        </div>
      ) : null}
      {summary && isSimulated(bet) ? (
        <div className="sim-row">
          <SimulatedTag />
        </div>
      ) : null}

      {summary ? (
        <div className="stat-row">
          <Tile
            label="Stake"
            value={formatUsdc(summary.amount)}
            info={
              <ExplorerLink
                signature={betSignature}
                network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
                what="bet"
              />
            }
          />
          <Tile label="Entry price" value={cents(f.entryPriceUsd)} />
          {f.paysIfRightUsd === null ? null : (
            // each contract pays a dollar, so the payout and the contracts held are the same number
            <Tile label="Contracts" value={formatContracts(f.paysIfRightUsd)} />
          )}
          {isResolved(read.state) ? null : (
            <>
              <Tile label="Price now" value={cents(f.markPriceUsd)} />
              <Tile
                label="Pays if right"
                value={f.paysIfRightUsd === null ? "—" : formatUsdc(f.paysIfRightUsd)}
              />
            </>
          )}
          {loanOpen ? null : <MarketClosesTile closeTime={summary.closeTime} now={now} wide />}
        </div>
      ) : null}
    </>
  );
}

/** When the bet's market closes, with the time left while it is open. On a Loan it sits beside the Loan's own Deadline. */
export function MarketClosesTile({
  closeTime,
  now,
  wide,
}: {
  closeTime: bigint;
  now: bigint;
  wide?: boolean;
}) {
  return (
    <Tile
      label="Market closes"
      wide={wide}
      value={formatDeadline(closeTime)}
      chip={closeTime > now ? formatCountdown(closeTime - now) : undefined}
    />
  );
}
