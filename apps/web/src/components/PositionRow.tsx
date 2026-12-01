import { NETWORK } from "@/lib/config";
import { formatUsdc } from "@/lib/money";
import { closesCountdown } from "@/lib/pm/bets";
import type { PmSide } from "@/lib/pm/market";
import { Button } from "./Button";
import { ExplorerLink } from "./ExplorerLink";
import type { PositionRead } from "./usePmPosition";

const shares = (micro: number) => (micro / 1e6).toLocaleString("en-GB", { maximumFractionDigits: 2 });

/** One of the wallet's positions as a row: the market, the side with its shares and what they are worth, and how it stands. */
export function PositionRow({
  title,
  side,
  read,
  now,
  claim,
  busy,
  canClaim,
  error,
  onClaim,
}: {
  title: string;
  side: PmSide;
  /** Undefined while the market and the wallet's balance are being read. */
  read: PositionRead | undefined;
  now: number;
  /** The signature of a claim that went through. */
  claim?: string;
  busy: boolean;
  canClaim: boolean;
  error?: string;
  onClaim: () => void;
}) {
  const won = read?.winner === (side === "yes" ? 1 : 2);
  let standing: React.ReactNode = <span className="pos-state muted">Reading…</span>;
  if (read) {
    if (read.winner === 0)
      standing = (
        <span className="pos-state muted">
          {now >= read.end ? "Waiting for the result" : `Closes in ${closesCountdown(read.end, now)}`}
        </span>
      );
    else if (!won) standing = <span className="pos-state muted">Lost</span>;
    else if (read.amount > 0)
      standing = (
        <>
          <span className="pos-state tone-profit">Won</span>
          <Button variant="primary" size="small" disabled={busy || !canClaim} onClick={onClaim}>
            {busy ? "Claiming…" : `Claim ${formatUsdc(BigInt(read.amount))}`}
          </Button>
        </>
      );
    else standing = <span className="pos-state muted">Claimed</span>;
  }
  return (
    <li className="pos-row">
      <div className="pos-main">
        <span className="pos-title">{read?.title ?? title}</span>
        <span className="pos-sub">
          <span className={side === "yes" ? "tone-profit" : "tone-loss"}>
            {side === "yes" ? "Yes" : "No"}
          </span>
          {read ? ` · ${shares(read.amount)} shares · worth ${formatUsdc(BigInt(read.worth))}` : ""}
          {claim && (
            <>
              {" · "}
              <ExplorerLink signature={claim} network={NETWORK} what="winning payout" />
            </>
          )}
        </span>
        {error && <span role="alert">{error}</span>}
      </div>
      <div className="pos-side">{standing}</div>
    </li>
  );
}
