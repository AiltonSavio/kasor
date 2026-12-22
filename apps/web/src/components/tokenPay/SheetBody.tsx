import { CoinGeckoWords } from "@/components/tokens/CoinGeckoWords";
import { formatCents, formatUsdc } from "@/lib/money";
import { PRICE_MOVED } from "@/lib/tokenPay";
import { SWAP_RULES, type SwapQuote } from "@/lib/tokenSwap";
import { THRESHOLDS } from "@/lib/tokenVerdict";
import { Button } from "../Button";
import { InPlace } from "../InPlace";
import { SkLine } from "../Skeletons";
import { TokenAmount } from "../TokenAmount";
import type { Purpose, TokenPaySheet } from "../TokenPaySheet";
import { Gap, TokenRows } from "./TokenList";
import { EXTRA_USDC, PHASE_WORDS, SINGLE_WORDS, WORDS, whatStillPays } from "./words";

/** The lines under a quote's rows: `children` is the status line (the approvals, the step under way or a note). */
function QuoteNotes({ purpose, quote, children }: { purpose: Purpose; quote: SwapQuote; children: string }) {
  const moves =
    quote.impact > THRESHOLDS.thinImpact
      ? `This sale moves its price ${(quote.impact * 100).toFixed(1)}%.`
      : undefined;
  const status = (
    <p className="muted confirm-note" role="status">
      {children}
    </p>
  );
  // A Pack's sheet says the approvals, then one more line only when this swap has something to add: fees, slippage
  // and what follows Reveal are on the Risks page.
  if (purpose === "pack") {
    const more = [moves, quote.mode === "ExactIn" ? EXTRA_USDC : undefined].filter(Boolean).join(" ");
    return (
      <>
        {status}
        {more ? <p className="muted confirm-note">{more}</p> : null}
        <CoinGeckoWords />
      </>
    );
  }
  const surplus =
    quote.mode === "ExactIn" ? "Anything above the gap stays in your wallet as USDC." : undefined;
  return (
    <>
      {surplus || moves ? (
        <p className="muted confirm-note">{[surplus, moves].filter(Boolean).join(" ")}</p>
      ) : null}
      <CoinGeckoWords />
      {status}
    </>
  );
}

export function SheetBody({
  purpose = "pack",
  payable = true,
  swaps = true,
  singleToken,
  ended,
  state,
  onPick,
  onBack,
  onSwap,
  onRetry,
  onClose,
}: Omit<Parameters<typeof TokenPaySheet>[0], "open">) {
  switch (state.step) {
    case "no-funds":
      return (
        <>
          <p>{`A ${formatUsdc(state.due)} Pack is paid in USDC, or in ${state.ticker}. Add either to this wallet then press Rip again.`}</p>
          <div className="actions">
            <Button variant="primary" onClick={onClose}>
              Close
            </Button>
          </div>
        </>
      );
    case "loading":
      return (
        <>
          <div className="tp-gap" aria-busy="true">
            <SkLine width="4.5em" className="tp-gap-figure" />
            <SkLine width="12em" />
          </div>
          <ul className="tp-rows" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <li key={i} className="tp-row off">
                <span className="tp-icon tp-mark" />
                <span className="tp-name">
                  <SkLine width="4em" />
                  <SkLine width="5em" />
                </span>
              </li>
            ))}
          </ul>
          <p className="muted confirm-note" role="status">
            Reading the tokens in your wallet.
          </p>
        </>
      );
    case "error":
      return (
        <>
          <InPlace because="screen">{state.words}</InPlace>
          <div className="actions">
            <Button variant="primary" onClick={onRetry}>
              Try again
            </Button>
            <Button onClick={onClose}>Close</Button>
          </div>
        </>
      );
    case "list":
    case "quoting": {
      const refused = state.step === "list" ? state.refused : undefined;
      const listed = state.report.tokens.some((t) => t.mint === refused?.mint);
      /** The token she pressed on has left the wallet: its refusal has no row to stand beside. */
      const gone = refused && !listed ? refused : undefined;
      const again = refused && listed && swaps ? refused.mint : undefined;
      const otherTokenPays = state.report.tokens.some(
        (t) => t.mint !== refused?.mint && t.verdict !== "cant-pay",
      );
      return (
        <>
          <Gap report={state.report} purpose={purpose} />
          {gone ? <InPlace because="screen">{gone.words}</InPlace> : null}
          <TokenRows
            report={state.report}
            refused={refused}
            quoting={state.step === "quoting" ? state.token.mint : undefined}
            swaps={swaps}
            onPick={onPick}
          />
          {swaps ? null : (
            <p className="muted confirm-note" role="status">
              Pay for this Pack in USDC.
            </p>
          )}
          {refused && swaps ? (
            <>
              <p className="muted confirm-note" role="status">
                {whatStillPays(state.report, purpose, otherTokenPays)}
              </p>
              <div className="actions">
                {again ? <Button onClick={() => onPick(again)}>Try again</Button> : null}
                <Button onClick={onClose}>Close</Button>
              </div>
            </>
          ) : null}
          <CoinGeckoWords />
        </>
      );
    }
    case "quote":
    case "swapping": {
      const { token, quote, report } = state;
      const swapping = state.step === "swapping";
      const single = purpose === "pack" && !!state.single;
      return (
        <>
          <div className="tp-spend">
            <p className="tp-spend-label">You spend</p>
            <p className="tp-spend-figure">
              <TokenAmount amount={quote.spendMax} decimals={token.decimals} token={token} how="up" />
            </p>
            <p className="tp-spend-sub">
              {[quote.mode === "ExactOut" ? "At most" : undefined, token.cost ? `≈ ${token.cost}` : undefined]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <dl className="sale-split confirm-rows">
            <div>
              <dt>You get</dt>
              <dd>
                {quote.mode === "ExactIn" ? "At least " : ""}
                {formatCents(quote.receiveMin).slice(1)} USDC
              </dd>
            </div>
            <div>
              <dt>Most it can slip</dt>
              <dd>{SWAP_RULES.slippageBps / 100}%</dd>
            </div>
            <div className="sale-received">
              <dt>{WORDS[purpose].row}</dt>
              <dd>{report.dueLocal}</dd>
            </div>
          </dl>
          {state.step === "quote" && state.moved ? (
            <InPlace because="screen" kind="warning">
              {PRICE_MOVED}
            </InPlace>
          ) : null}
          <QuoteNotes purpose={purpose} quote={quote}>
            {!payable
              ? "Pay for this seat in USDC."
              : state.step === "quote" && state.note
                ? state.note
                : swapping
                  ? (single ? SINGLE_WORDS : PHASE_WORDS[purpose])[state.phase]
                  : single
                    ? SINGLE_WORDS.approvals
                    : WORDS[purpose].approvals}
          </QuoteNotes>
          <div className="actions tp-actions">
            {payable ? (
              <Button variant="primary" onClick={onSwap} pending={swapping}>
                {swapping ? "Swapping" : `Swap ${token.symbol} and ${WORDS[purpose].verb}`}
              </Button>
            ) : (
              <Button variant="primary" disabled>
                Unavailable
              </Button>
            )}
            <Button variant="quiet" disabled={swapping} onClick={onBack}>
              {singleToken ? "Back to payment options" : "Pick another token"}
            </Button>
          </div>
        </>
      );
    }
    case "failed":
      return (
        <>
          <InPlace because="screen">{state.words}</InPlace>
          <div className="actions">
            {ended ? null : (
              <Button variant="primary" onClick={onBack}>
                {singleToken ? "Back to payment options" : "Pick another token"}
              </Button>
            )}
            <Button variant={ended ? "primary" : "secondary"} onClick={onClose}>
              Close
            </Button>
          </div>
        </>
      );
    case "unknown":
      return (
        <>
          <div className="tp-unknown">
            <InPlace because="screen">{state.words}</InPlace>
          </div>
          <div className="actions">
            <Button onClick={onClose}>Close</Button>
          </div>
        </>
      );
    case "paymentRequested":
    case "done":
      return (
        <>
          <p role="status">
            {state.step === "paymentRequested"
              ? "Your swap went through. Check your Pack payment before trying again."
              : "Your swap went through. No Pack was bought."}
          </p>
          <div className="actions">
            <Button onClick={onClose}>Close</Button>
          </div>
        </>
      );
  }
}
