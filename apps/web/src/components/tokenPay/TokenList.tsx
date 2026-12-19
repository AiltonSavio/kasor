import { formatUsdc } from "@/lib/money";
import { tokenFigure } from "@/lib/tokenAmount";
import type { Refusal } from "@/lib/tokenPay";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { InPlace } from "../InPlace";
import { TokenAmount } from "../TokenAmount";
import type { Purpose } from "../TokenPaySheet";
import { REFUSED_WORDS, VERDICT_WORDS, WORDS } from "./words";

function TokenIcon({ token }: { token: TokenVerdict }) {
  return token.image ? (
    // biome-ignore lint/performance/noImgElement: a token's picture on CoinGecko's own image host, 36 px
    <img className="tp-icon" src={token.image} alt="" width={36} height={36} />
  ) : (
    <span className="tp-icon tp-mark" aria-hidden="true">
      {token.symbol.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Gap({ report, purpose }: { report: VerdictsReport; purpose: Purpose }) {
  const seat = purpose === "seat" || purpose === "seat-open";
  return (
    <div className="tp-gap">
      <p className="tp-gap-figure">{report.gap}</p>
      <p className="tp-gap-label">to cover</p>
      <p className="tp-gap-facts">
        {seat
          ? `${formatUsdc(BigInt(report.due)).slice(1)} USDC seat · its price stays in USDC`
          : `${report.dueLocal} ${WORDS[purpose].due} · ${report.heldLocal} in USDC`}
      </p>
    </div>
  );
}

export function TokenRows({
  report,
  refused,
  quoting,
  swaps,
  onPick,
}: {
  report: VerdictsReport;
  refused?: Refusal;
  quoting?: string;
  /** Off on devnet: each token's verdict shows, and none can be picked. */
  swaps: boolean;
  onPick: (mint: string) => void;
}) {
  if (report.tokens.length === 0) return <p className="muted">No other token in this wallet has a market.</p>;
  return (
    <ul className="tp-rows">
      {report.tokens.map((t) => {
        const refusedNow = refused?.mint === t.mint ? refused : undefined;
        const pickable = swaps && t.verdict !== "cant-pay" && !refusedNow;
        const held = BigInt(t.amount);
        const reason = refusedNow ? (
          <InPlace because="disabled">
            {refusedNow.needed !== undefined && refusedNow.needed > held ? (
              <>
                Not enough in the wallet: this swap needs{" "}
                <TokenAmount amount={refusedNow.needed - held} decimals={t.decimals} token={t} how="up" />{" "}
                more
              </>
            ) : (
              refusedNow.words
            )}
          </InPlace>
        ) : t.verdict === "cant-pay" ? (
          t.reason
        ) : undefined;
        const inside = (
          <>
            <TokenIcon token={t} />
            <span className="tp-name">
              <span className="tp-symbol">{t.symbol}</span>
              <span className={`tp-verdict ${refusedNow ? "cant-pay" : t.verdict}`}>
                {quoting === t.mint
                  ? "Getting a quote"
                  : refusedNow
                    ? REFUSED_WORDS
                    : VERDICT_WORDS[t.verdict]}
              </span>
            </span>
            <span className="tp-held">
              <span className="tp-amount">{tokenFigure(BigInt(t.amount), t.decimals)}</span>
              <span className="tp-value">{t.value}</span>
            </span>
            {reason ? <div className="tp-reason">{reason}</div> : null}
          </>
        );
        return (
          <li key={t.mint}>
            {pickable ? (
              <button
                type="button"
                className="tp-row"
                aria-busy={quoting === t.mint || undefined}
                disabled={quoting !== undefined}
                onClick={() => onPick(t.mint)}
              >
                {inside}
              </button>
            ) : (
              <div className="tp-row off">{inside}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
