import Image from "next/image";
import { useEffect, useRef, useState } from "react";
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
  return (
    <section className="preview-results" aria-label="Wallet results">
      <h2>{report.short === "0" ? "USDC covers this amount" : `${report.gap} short`}</h2>
      <p>
        The wallet holds {formatExact(BigInt(report.usdcHeld))} toward {formatExact(BigInt(report.due))}.
      </p>
      <a className="preview-source" href={report.attribution.url}>
        <Image unoptimized src="/brand/coingecko.svg" width="32" height="32" alt="" />
        {report.attribution.text}
      </a>
      {report.short !== "0" && !report.tokens.length && <p>No other tokens to check in this wallet.</p>}
      <ul>
        {report.tokens.map((t) => {
          const choice = selected?.mint === t.mint ? selected : undefined;
          return (
            <li key={t.mint}>
              <div className="preview-token">
                <strong>{t.symbol}</strong>
                <span>{labels[t.verdict]}</span>
              </div>
              <p>{t.reason}</p>
              {t.verdict !== "cant-pay" && t.spend && (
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
              )}
              {choice?.kind === "error" && (
                <p role="alert">Jupiter couldn’t quote this amount. Try again or pick another token.</p>
              )}
              {choice?.kind === "ready" && (
                <div className="preview-quote">
                  <h3>Jupiter quote</h3>
                  <p>
                    <time dateTime={choice.at}>{choice.at.slice(11, 19)} UTC</time>
                  </p>
                  <dl>
                    <dt>You’d spend</dt>
                    <dd>
                      {tokenUnits(choice.quote.spend, t.decimals)} {t.symbol}
                      {t.previewCost && <small>About {t.previewCost}</small>}
                    </dd>
                    <dt>You’d get</dt>
                    <dd>{formatExact(BigInt(choice.quote.expected))}</dd>
                    <dt>At least (1% slip)</dt>
                    <dd>{formatExact(BigInt(choice.quote.minimum))}</dd>
                  </dl>
                  {BigInt(choice.quote.minimum) < BigInt(report.short) ? (
                    <p>The minimum falls short of the gap.</p>
                  ) : (
                    <p>The minimum covers the gap. Any extra stays as USDC.</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {report.notListed > 0 && (
        <p>
          {report.notListed === 1
            ? "One more token wasn’t priced."
            : `${report.notListed} more tokens weren’t priced.`}
        </p>
      )}
    </section>
  );
}
