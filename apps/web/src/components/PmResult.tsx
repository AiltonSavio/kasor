import { formatOwed, formatUsdc } from "@/lib/money";
import { sideWon } from "@/lib/pm/market";
import { netAfterRepay } from "@/lib/pm/winExit";
import { Button } from "./Button";

type Props = {
  side: "yes" | "no";
  /** The market's result: 0 before it is posted, 1 YES, 2 NO. */
  winner: number;
  /** The winning tokens in the wallet, in USDC base units (each pays one). */
  winnings: bigint;
  /** What the Loan owes now. */
  owed: bigint;
  isPlayer: boolean;
  busy?: boolean;
  /** Take the winnings and repay in one approval. */
  onTake: () => void;
  /** Open the sale's question with Collector Crypt's price. */
  onSell: () => void;
};

/**
 * A resolved bet on an open Loan, with the one tap that ends it (ticket 46). A win takes the winnings and repays together, so
 * the Card comes back without waiting for the Deadline's sale. A loss sells the Card now: the change is the Player's today and the
 * Pool's USDC is free again, instead of both waiting for the Deadline.
 */
export function PmResult(p: Props) {
  if (p.winner === 0) return null;
  const won = sideWon(p.side, p.winner);
  if (won && p.winnings <= 0n) return null;
  const owed = formatOwed(p.owed);
  return (
    <section className={`pm-result ${won ? "won" : "lost"}`} aria-labelledby="pm-result-title">
      <h2 id="pm-result-title" className="pm-result-title">
        {won ? "Your side won" : "Your side lost"}
      </h2>
      <p className="pm-result-text">
        {won
          ? p.winnings >= p.owed
            ? `Take ${formatUsdc(p.winnings)} of winnings and repay ${owed} in one approval. The Card comes back and ${formatUsdc(netAfterRepay(p.winnings, p.owed))} stays in your wallet.`
            : `Take ${formatUsdc(p.winnings)} of winnings and repay in one approval: the rest of the ${owed} comes from your wallet. The Card comes back.`
          : "The bet pays nothing. Sell the Card now to repay the Loan and take the change today, instead of waiting for the sale at the Deadline."}
      </p>
      <Button
        variant="primary"
        disabled={!p.isPlayer || p.busy}
        pending={p.busy}
        onClick={won ? p.onTake : p.onSell}
      >
        {won ? "Take winnings and repay" : "Sell Card now"}
      </Button>
    </section>
  );
}
