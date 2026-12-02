import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { formatExact } from "@/lib/money";
import { type PreviewQuote, previewQuote } from "@/lib/walletPreview";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { Button } from "./Button";

export type QuoteState =
  | { kind: "loading"; mint: string }
  | { kind: "error"; mint: string }
  | { kind: "ready"; mint: string; at: string; quote: PreviewQuote };

const labels = { "can-pay": "Can pay", "thin-market": "Thin market", "cant-pay": "Can’t pay" };

function tokenUnits(amount: string, decimals: number) {
  const padded = amount.padStart(decimals + 1, "0");
  if (!decimals) return padded;
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  return padded.slice(0, -decimals) + (fraction ? `.${fraction}` : "");
}

function Credit({ link }: { link: boolean }) {
  const inside = (
    <>
      <Image unoptimized src="/brand/coingecko.svg" width="20" height="20" alt="" />
      {ATTRIBUTION.text}
    </>
  );
  return link ? (
    <a className="preview-credit" href={ATTRIBUTION.url}>
      {inside}
    </a>
  ) : (
    <p className="preview-credit">{inside}</p>
  );
}

/** The results panel before there are results: three rows still to come, shimmering while the wallet is read. */
export function PreviewWaiting({ busy }: { busy: boolean }) {
  return (
    <div className="preview-waiting" aria-busy={busy || undefined}>
      <h2 className="preview-label">{busy ? "Reading the wallet" : "Results"}</h2>
      <ul aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <li key={i} className={busy ? "busy" : undefined}>
            <span className="sk preview-ghost-icon" />
            <span className="preview-ghost-lines">
              <span className="sk preview-ghost-name" />
              <span className="sk preview-ghost-reason" />
            </span>
            <span className="sk preview-ghost-verdict" />
          </li>
        ))}
      </ul>
      <Credit link={false} />
    </div>
  );
}

function TokenIcon({ token }: { token: TokenVerdict }) {
  const [failed, setFailed] = useState(false);
  return token.image && !failed ? (
    // biome-ignore lint/performance/noImgElement: a token's picture from CoinGecko's image hosts, any size, not optimised by Next
    <img className="preview-icon" src={token.image} alt="" onError={() => setFailed(true)} />
  ) : (
    <span className="preview-icon letter" aria-hidden="true">
      {token.symbol.slice(0, 1)}
    </span>
  );
}

export function PreviewVerdicts({
  report,
  initialQuote,
}: {
  report: VerdictsReport;
  initialQuote?: QuoteState;
}) {
  const [selected, select] = useState(initialQuote);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  const getQuote = async (token: TokenVerdict) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    select({ kind: "loading", mint: token.mint });
    try {
      const quote = await previewQuote(token, controller.signal);
      if (!controller.signal.aborted)
        select({ kind: "ready", mint: token.mint, at: new Date().toISOString(), quote });
    } catch {
      if (!controller.signal.aborted) select({ kind: "error", mint: token.mint });
    }
  };
  const held = BigInt(report.usdcHeld);
  const due = BigInt(report.due);
  const filled = due > 0n ? Number(((held >= due ? due : held) * 1000n) / due) / 10 : 0;
  return (
    <section className="preview-results content-in" aria-label="Wallet results">
      <h2>{report.short === "0" ? "USDC covers this amount" : `${report.gap} short`}</h2>
      <div className="preview-meter" aria-hidden="true">
        <span className="preview-meter-fill" style={{ width: `${filled}%` }} />
      </div>
      <p className="preview-held">
        The wallet holds {formatExact(held)} toward {formatExact(due)}.
      </p>
      {report.short !== "0" && !report.tokens.length && (
        <p className="preview-none">No other tokens to check in this wallet.</p>
      )}
      {report.tokens.length > 0 && (
        <ul>
          {report.tokens.map((t) => {
            const choice = selected?.mint === t.mint ? selected : undefined;
            const covers = choice?.kind === "ready" && BigInt(choice.quote.minimum) >= BigInt(report.short);
            const quoteButton = t.verdict !== "cant-pay" && t.spend && (
              <Button
                size="small"
                variant="secondary"
                pending={choice?.kind === "loading"}
                onClick={() => void getQuote(t)}
              >
                {choice?.kind === "loading"
                  ? "Getting quote"
                  : choice?.kind === "ready"
                    ? "Refresh quote"
                    : "Get quote"}
              </Button>
            );
            return (
              <li key={t.mint}>
                <TokenIcon token={t} />
                <div className="preview-token">
                  <div className="preview-token-head">
                    <strong>{t.symbol}</strong>
                    <span className="preview-value">{t.value}</span>
                    <span className={`preview-verdict ${t.verdict}`}>{labels[t.verdict]}</span>
                  </div>
                  <p className="preview-reason">{t.reason}</p>
                </div>
                {choice?.kind !== "ready" && quoteButton && <div className="preview-ask">{quoteButton}</div>}
                {choice?.kind === "error" && (
                  <p className="preview-ask" role="alert">
                    Jupiter couldn’t quote this amount. Try again or pick another token.
                  </p>
                )}
                {choice?.kind === "ready" && (
                  <div className="preview-quote content-in">
                    <div className="preview-quote-head">
                      <h3>Jupiter quote</h3>
                      <time dateTime={choice.at}>{choice.at.slice(11, 19)} UTC</time>
                    </div>
                    <dl>
                      <div>
                        <dt>You’d spend</dt>
                        <dd>
                          {tokenUnits(choice.quote.spend, t.decimals)} {t.symbol}
                          {t.previewCost && <small>About {t.previewCost}</small>}
                        </dd>
                      </div>
                      <div>
                        <dt>You’d get</dt>
                        <dd>{formatExact(BigInt(choice.quote.expected))}</dd>
                      </div>
                      <div>
                        <dt>At least (1% slippage)</dt>
                        <dd>{formatExact(BigInt(choice.quote.minimum))}</dd>
                      </div>
                    </dl>
                    <p className={covers ? "preview-outcome covers" : "preview-outcome short"}>
                      {covers
                        ? "The minimum covers the gap. Any extra stays as USDC."
                        : "The minimum falls short of the gap."}
                    </p>
                    {quoteButton}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {report.notListed > 0 && (
        <p className="preview-none">
          {report.notListed === 1
            ? "One more token wasn’t priced."
            : `${report.notListed} more tokens weren’t priced.`}
        </p>
      )}
      <Credit link />
    </section>
  );
}
