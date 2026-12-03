import { formatOwed, formatUsdc } from "@/lib/money";
import { sideWon } from "@/lib/pm/market";
import { netAfterRepay } from "@/lib/pm/winExit";
import { Button } from "./Button";

type Props = {
  side: "yes" | "no";
  winner: number;
  winnings: bigint;
  owed: bigint;
  isPlayer: boolean;
  busy?: boolean;
  onTake: () => void;
  onSell: () => void;
};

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
          ? `Your wallet holds ${formatUsdc(p.winnings)} of winnings on this market, from every bet on it. Take them all and repay this Card's ${owed} in one approval: the Card comes back and ${
              p.winnings >= p.owed
                ? `${formatUsdc(netAfterRepay(p.winnings, p.owed))} stays in your wallet.`
                : `${formatOwed(p.owed - p.winnings)} of it comes from your wallet's USDC.`
            } Figures are rounded to the cent.`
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
