"use client";

import { address } from "@solana/kit";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useReducer, useRef, useState } from "react";
import { CoinGeckoWords } from "@/components/tokens/CoinGeckoLink";
import { sendAndConfirm } from "@/lib/chain";
import { listedTokens } from "@/lib/checkout/inputSwap";
import {
  BALANCE_CHANGED,
  CHANGED,
  checkSwapCovers,
  freshQuoteStep,
  payableInput,
} from "@/lib/checkout/payment";
import type { RipAttempt } from "@/lib/checkoutRun/ripAttempt";
import { USDC_MINT } from "@/lib/config";
import { tokenVerdictsRead, UNREADABLE } from "@/lib/data/tokenVerdicts";
import { formatCents, formatShortfall, formatUsdc } from "@/lib/money";
import { type Compose, composer, fitPackSwap, TABLE_UNREADABLE } from "@/lib/packOneApproval";
import { fitSeatQuote, seatTransaction } from "@/lib/packSplit/tokenSeat";
import type { SplitSummary } from "@/lib/packSplit/types";
import { tokenFigure } from "@/lib/tokenAmount";
import {
  DECLINED_SWAP,
  INITIAL_SHEET,
  PRICE_MOVED,
  type Refusal,
  ROUTE_CHANGED,
  SEAT_OPEN_UNKNOWN,
  SHEET_WAIT,
  type SheetState,
  SWAP_FAILED,
  SWAP_SLOW,
  SWAP_UNKNOWN,
  type SwapPhase,
  sheetReduce,
  swapAndSeat,
  swapThenRip,
} from "@/lib/tokenPay";
import {
  quoteSwap,
  SWAP_RULES,
  type SwapQuote,
  SwapRefused,
  SwapShort,
  swapTransaction,
} from "@/lib/tokenSwap";
import { THRESHOLDS } from "@/lib/tokenVerdict";
import type { AppWallet } from "@/lib/wallet/types";
import { within } from "@/lib/within";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { InPlace } from "./InPlace";
import { SkLine } from "./Skeletons";
import { TokenAmount } from "./TokenAmount";

const VERDICT_WORDS: Record<TokenVerdict["verdict"], string> = {
  "can-pay": "Can pay",
  "thin-market": "Thin market",
  "cant-pay": "Can't pay",
};
/** A token whose live quote refused it, whatever the report said of it. */
const REFUSED_WORDS = "Can't pay now";
const PHASE_WORDS: Record<Purpose, Record<SwapPhase, string>> = {
  pack: {
    preparing: "Preparing the swap.",
    approving: "Approve the swap in your wallet. The Pack is the second approval.",
    confirming: "Swapping into USDC. The Pack payment comes next.",
  },
  loan: {
    preparing: "Preparing the swap.",
    approving: "Approve in your wallet.",
    confirming: "Swapping and repaying.",
  },
  seat: {
    preparing: "Preparing the swap and the seat.",
    approving: "Approve in your wallet: the swap and the seat go together.",
    confirming: "Swapping and taking your seat.",
  },
  "seat-open": {
    preparing: "Preparing the swap.",
    approving: "Approve the swap in your wallet. The seat is the second approval.",
    confirming: "Swapping into USDC. The seat comes next.",
  },
};
/** A Pack whose swap and payment share one transaction. */
const SINGLE_WORDS = {
  approvals:
    "One approval, on trial in this browser: the swap and the Pack go together. If either fails, neither happens.",
  preparing: "Preparing the swap and the Pack.",
  approving: "Approve in your wallet: the swap and the Pack go together.",
  confirming: "Swapping and paying for the Pack.",
};
const NO_QUOTE = "No swap quote can be read right now. Try again in a moment.";
/** Why a token cannot pay right now, with what the swap needs of it when the wallet holds too little. */
const refusalOf = (error: unknown) => ({
  words: error instanceof SwapRefused ? error.message : NO_QUOTE,
  needed: error instanceof SwapShort ? error.needed : undefined,
});

export function AnyTokenLine({ held }: { held: bigint }) {
  const sol = useId();
  return (
    <p className="muted pack-hint any-token">
      <span className="any-token-marks">
        <svg width="20" height="20" viewBox="0 0 18 18" aria-hidden="true">
          <defs>
            <linearGradient id={sol} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#9945ff" />
              <stop offset="1" stopColor="#14f195" />
            </linearGradient>
          </defs>
          <circle cx="9" cy="9" r="8.5" fill="#000" stroke="#4b5967" />
          <path d="M6.2 4.8h7.6l-2 2H4.2zM4.2 8h7.6l2 2H6.2zM6.2 11.2h7.6l-2 2H4.2z" fill={`url(#${sol})`} />
        </svg>
        <svg width="20" height="20" viewBox="0 0 18 18" aria-hidden="true">
          <circle cx="9" cy="9" r="9" fill="#2775ca" />
          <path
            d="M11.3 6.6c-.4-.7-1.2-1.1-2.3-1.1-1.4 0-2.3.7-2.3 1.7 0 2.4 4.8 1.2 4.8 3.7 0 1.1-1 1.8-2.5 1.8-1.2 0-2.1-.5-2.5-1.3M9 4.2v1.3M9 12.7v1.2"
            fill="none"
            stroke="#fff"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      </span>
      {formatUsdc(held)} USDC · any token you hold pays the rest
    </p>
  );
}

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

function Gap({ report, purpose }: { report: VerdictsReport; purpose: Purpose }) {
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

function TokenRows({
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

export function TokenPaySheet({
  open,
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
}: {
  open: boolean;
  purpose?: Purpose;
  /** False on devnet for a seat: a token can be picked for its live quote and verdict, and the quote pays nothing. */
  payable?: boolean;
  /** Whether a token can be picked at all: off on devnet for a pack, where only the verdicts show. */
  swaps?: boolean;
  singleToken?: boolean;
  /** A failed swap ends the payment attempt it belongs to: the sheet then offers Close alone, and Rip starts a new one. */
  ended?: boolean;
  state: SheetState;
  onPick: (mint: string) => void;
  onBack: () => void;
  onSwap: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const busy = state.step === "swapping";
  const title =
    state.step !== "no-funds"
      ? WORDS[purpose].title
      : state.held === 0n
        ? state.solReserved
          ? "This wallet has no USDC and too little SOL"
          : `This wallet has no USDC or ${state.ticker}`
        : `This wallet needs ${formatShortfall(state.due - state.held)} more USDC, or ${state.ticker}`;
  return (
    <Dialog
      open={open}
      title={title}
      hideCloseIcon={state.step === "no-funds"}
      onClose={busy ? () => {} : onClose}
    >
      <div className="token-pay">
        <SheetBody
          purpose={purpose}
          payable={payable}
          swaps={swaps}
          singleToken={singleToken}
          ended={ended}
          state={state}
          onPick={onPick}
          onBack={onBack}
          onSwap={onSwap}
          onRetry={onRetry}
          onClose={onClose}
        />
      </div>
    </Dialog>
  );
}

const EXTRA_USDC = "Extra USDC from the swap stays in your wallet.";

export type Purpose = "pack" | "loan" | "seat" | "seat-open";

const SEAT_WORDS = {
  title: "Pay your seat with a token",
  due: "seat",
  row: "Your seat",
  verb: "take seat",
  afterAdding: "take your seat",
};
const WORDS: Record<
  Purpose,
  { title: string; due: string; row: string; approvals: string; verb: string; afterAdding: string }
> = {
  pack: {
    title: "Pay with a token you hold",
    due: "pack",
    row: "Pack",
    approvals: "Two approvals: the swap, then the Pack.",
    verb: "rip",
    afterAdding: "press Rip",
  },
  loan: {
    title: "Pay with a token you hold",
    due: "owed",
    row: "You owe",
    approvals: "One approval: the swap and the Repay go together. If either fails, neither happens.",
    verb: "repay",
    afterAdding: "press Repay",
  },
  seat: {
    ...SEAT_WORDS,
    approvals: "One approval: the swap and the seat go together. If either fails, neither happens.",
  },
  "seat-open": {
    ...SEAT_WORDS,
    approvals:
      "Two approvals: first the swap, then the seat. If the seat fails after the swap, the USDC stays in your wallet.",
  },
};

/**
 * What still pays once a token's quote refused it: another token in the list that can pay, else USDC, with what is
 * left to add. A token's page lists its own token alone, so there it is always USDC.
 */
function whatStillPays(report: VerdictsReport, purpose: Purpose, otherTokenPays: boolean) {
  const due = BigInt(report.due);
  const held = BigInt(report.usdcHeld);
  const afterAdding = WORDS[purpose].afterAdding;
  if (held >= due)
    return `The ${formatUsdc(held)} USDC in this wallet pays for it: close this and pay in USDC.`;
  const add = held === 0n ? `${formatShortfall(due)} USDC` : `${formatShortfall(due - held)} more USDC`;
  if (otherTokenPays) return `Pick another token, or add ${add} and ${afterAdding}.`;
  return held === 0n
    ? `This wallet holds no USDC. Add ${add} to it, then ${afterAdding}.`
    : `Pay in USDC instead: add ${add} to this wallet, then ${afterAdding}.`;
}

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

function SheetBody({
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

type QuoteInput = Parameters<typeof quoteSwap>[0];

type TokenPayOptions =
  /** `rip` answers whether the pack was bought. With `swaps` off (devnet) the sheet shows the verdicts only. */
  | {
      purpose: "pack";
      attempt?: RipAttempt;
      wallet: AppWallet | undefined;
      /** Given `compose`, the Pack is paid by the one transaction it builds: the swap in front of the Pack's payment. */
      rip: (compose?: Compose) => Promise<boolean>;
      /** Offer one approval where the swap fits beside the Pack's payment, in a checkout only. */
      oneApproval?: boolean;
      swaps?: boolean;
      /**
       * A checkout's own guards: `check` throws unless the Pack is still the one pressed, at its price, and the
       * wallet's USDC is short of it, and answers that USDC. The swap is quoted again for the gap it leaves before
       * the wallet is asked. `send` records the swap.
       */
      checkout?: {
        onlyMint?: string;
        outputSymbol?: string;
        check: (due: bigint) => Promise<bigint>;
        send?: (signed: Uint8Array, height: bigint) => Promise<string>;
      };
    }
  | {
      purpose: "loan";
      wallet: AppWallet | undefined;
      quote: (input: QuoteInput) => Promise<SwapQuote>;
      confirm: (quote: SwapQuote) => void;
    }
  /** A member's seat: the swap and `join_split` in one transaction. `payable` is false on devnet, which has no swap market. */
  | {
      purpose: "seat";
      wallet: AppWallet | undefined;
      payable: boolean;
      split: SplitSummary;
      answer: number;
      onTaken: () => void;
    }
  /** The opener's seat: the swap, then the server's co-signed `open_split`; `open` answers whether the split was opened. */
  | { purpose: "seat-open"; wallet: AppWallet | undefined; payable: boolean; open: () => Promise<boolean> };

export function useTokenPay(options: TokenPayOptions) {
  const { wallet } = options;
  const [state, dispatch] = useReducer(sheetReduce, INITIAL_SHEET);
  const attempt = options.purpose === "pack" ? options.attempt : undefined;
  const [open, setOpen] = useState(false);
  const close = () => {
    if (attempt) attempt.close();
    else setOpen(false);
  };
  const [swappedOnly, setSwappedOnly] = useState(false);
  const reads = useRef(0);
  const due = useRef(0n);
  /** Open on the preferred token once the wallet's tokens are read. */
  const prefer = useRef<string>(undefined);
  const whole = useRef(false);
  const seat = options.purpose === "seat" || options.purpose === "seat-open";
  const payable = options.purpose === "seat" || options.purpose === "seat-open" ? options.payable : true;

  const data = useQueryClient();
  const onlyMint = options.purpose === "pack" ? options.checkout?.onlyMint : undefined;
  const pageToken =
    options.purpose === "pack" && onlyMint ? (options.checkout?.outputSymbol ?? "") : undefined;
  const balances = useCallback(
    async (wallet: AppWallet) => {
      const report = await data.fetchQuery(
        tokenVerdictsRead(
          wallet.address,
          due.current,
          navigator.language || "en-US",
          seat || whole.current,
          onlyMint,
        ),
      );
      return listedTokens(report, onlyMint);
    },
    [data, seat, onlyMint],
  );

  const load = useCallback(async () => {
    if (!wallet) return;
    const read = ++reads.current;
    dispatch({ type: "open" });
    try {
      const report = await balances(wallet);
      if (read === reads.current) dispatch({ type: "loaded", report, pageToken });
    } catch (error) {
      if (read === reads.current)
        dispatch({ type: "unreadable", words: error instanceof SwapRefused ? error.message : UNREADABLE });
    }
  }, [wallet, balances, pageToken]);

  const forget = useCallback(() => setSwappedOnly(false), []);

  const show = useCallback(
    (amount: bigint, options: { prefer?: string; whole?: boolean } = {}) => {
      due.current = amount;
      prefer.current = options.prefer;
      whole.current = options.whole ?? options.prefer !== undefined;
      setSwappedOnly(false);
      setOpen(true);
      void load();
    },
    [load],
  );

  const pick = useCallback(
    async (mint: string) => {
      if (state.step !== "list" && state.step !== "quote") return;
      if (options.purpose === "pack" && options.swaps === false) return;
      const token = state.report.tokens.find((t) => t.mint === mint);
      if (!token || token.verdict === "cant-pay") return;
      dispatch({ type: "pick", mint });
      try {
        const quoteFor =
          options.purpose === "loan"
            ? options.quote
            : options.purpose === "seat" && options.payable && wallet
              ? (input: QuoteInput) =>
                  fitSeatQuote(
                    { split: options.split, answer: options.answer, player: address(wallet.address) },
                    { quote: (maxAccounts) => quoteSwap({ ...input, maxAccounts }) },
                  )
              : quoteSwap;
        const input = {
          inputMint: mint,
          spendable: BigInt(token.amount),
          short: BigInt(state.report.short),
          estimate: BigInt(token.spend ?? "0"),
        };
        // One approval belongs to a checkout's own payment attempt: its guards are the Pack payment's.
        if (options.purpose === "pack" && options.oneApproval && options.checkout && attempt && wallet) {
          const pack = { player: address(wallet.address), mint: USDC_MINT, price: BigInt(state.report.due) };
          const fit = await fitPackSwap(pack, (maxAccounts) => quoteSwap({ ...input, maxAccounts }));
          return dispatch({ type: "quoted", mint, ...fit });
        }
        dispatch({ type: "quoted", mint, quote: await quoteFor(input) });
      } catch (e) {
        dispatch({ type: "refused", mint, ...refusalOf(e) });
      }
    },
    [state, options, wallet, attempt],
  );

  useEffect(() => {
    const mint = prefer.current;
    if (state.step !== "list" || !mint) return;
    prefer.current = undefined;
    if (state.report.tokens.some((t) => t.mint === mint && t.verdict === "can-pay")) void pick(mint);
  }, [state, pick]);

  const swap = useCallback(async () => {
    if (!open || state.step !== "quote" || !wallet || !payable) return;
    if (options.purpose === "loan") {
      setOpen(false);
      return options.confirm(state.quote);
    }
    const onStep = (step: SwapPhase) => dispatch({ type: "step", step });
    if (options.purpose === "seat") {
      const { split, answer, onTaken } = options;
      const { quote } = state;
      const outcome = await swapAndSeat({
        prepare: () => seatTransaction({ split, answer, player: address(wallet.address), quote }),
        sign: (tx) => wallet.signTransaction(tx),
        send: sendAndConfirm,
        onStep,
      });
      dispatch({ type: "outcome", outcome });
      if (outcome.kind === "swapped") {
        setOpen(false);
        onTaken();
      }
      return;
    }
    const checkout = options.purpose === "pack" ? options.checkout : undefined;
    const then = options.purpose === "pack" ? options.rip : options.open;
    onStep("preparing");
    const due = BigInt(state.report.due);
    type Swap = Awaited<ReturnType<typeof swapTransaction>>;
    let swap: Swap & { receiveMin?: bigint };
    /** The wallet's tokens as read at this press: a refusal is told against them, not against what the sheet showed. */
    let read: VerdictsReport | undefined;
    const single = options.purpose === "pack" && !!state.single;
    const prepare = async (): Promise<
      | { step: "wallet"; swap: typeof swap }
      | { step: "single"; quote: SwapQuote }
      | { step: "review"; token: TokenVerdict; quote: SwapQuote; single: boolean }
    > => {
      if (!checkout) return { step: "wallet", swap: await swapTransaction(state.quote, wallet.address) };
      // The gap is the Pack's price less the USDC held now, whatever the sheet showed.
      const need = due - (await checkout.check(due));
      read = await balances(wallet);
      const token = payableInput(state.report, state.token.mint, read);
      const sizedFor = BigInt(read.short);
      if (sizedFor <= 0n) throw new Error(BALANCE_CHANGED);
      const held = BigInt(token.amount);
      const input = {
        inputMint: token.mint,
        spendable: held,
        short: need,
        estimate: (BigInt(token.spend ?? "0") * need) / sizedFor,
      };
      let quote: SwapQuote;
      if (single) {
        const pack = { player: address(wallet.address), mint: USDC_MINT, price: due };
        const fit = await fitPackSwap(pack, (maxAccounts) => quoteSwap({ ...input, maxAccounts }));
        // The sheet said one approval: a route that no longer fits is picked again, and then says two.
        if (!fit.single) throw new SwapRefused(fit.unread ? TABLE_UNREADABLE : ROUTE_CHANGED);
        quote = fit.quote;
      } else quote = await quoteSwap(input);
      if (freshQuoteStep(state.quote, quote, { need, held }) === "review")
        return { step: "review", token, quote, single };
      if (single) return { step: "single", quote };
      const built = await swapTransaction(quote, wallet.address);
      return { step: "wallet", swap: { ...built, receiveMin: quote.receiveMin } };
    };
    try {
      // Nothing is asked of the wallet until this ends, and a slow read never holds the sheet shut.
      const prepared = await within(SHEET_WAIT.preparingMs, prepare(), SWAP_SLOW);
      if (attempt?.cancelled) return;
      if (prepared.step === "review")
        return dispatch({
          type: "requoted",
          report: read ?? state.report,
          token: prepared.token,
          quote: prepared.quote,
          single: prepared.single,
        });
      if (prepared.step === "single") {
        if (options.purpose !== "pack") return;
        if (attempt && !attempt.approve()) return;
        const compose = composer(prepared.quote, address(wallet.address));
        // The Pack is reserved first; the wallet is asked once the transaction is built around its payment.
        const bought = await options.rip(async (issued) => {
          const bytes = await compose(issued);
          onStep("approving");
          return bytes;
        });
        // The sheet leaves with its attempt. How the payment ended is told by the page it was pressed on, as for a
        // Pack paid with USDC: only that page knows whether it failed, was declined or may still land.
        attempt?.finish();
        attempt?.close();
        if (bought) dispatch({ type: "outcome", outcome: { kind: "swapped", signature: "" } });
        return;
      }
      swap = prepared.swap;
    } catch (e) {
      if (attempt?.cancelled) return;
      // The token cannot pay right now: the payment is still hers to make, with this token later or another one.
      if (checkout && e instanceof SwapRefused)
        return dispatch({ type: "refused", mint: state.token.mint, ...refusalOf(e), report: read });
      attempt?.finish();
      const named = e instanceof SwapRefused || (e instanceof Error && (checkout || e.message === SWAP_SLOW));
      const words = named ? e.message : SWAP_FAILED;
      return dispatch({ type: "outcome", outcome: { kind: "failed", words } });
    }
    if (attempt && !attempt.approve()) return;
    const outcome = await swapThenRip(swap, {
      async sign(tx) {
        const signed = await wallet.signTransaction(tx);
        // The Pack, the balance or the wallet may have changed while the wallet was asked, and a tab hidden behind a
        // wallet app shows an old list: a fresh check decides whether the answer is sent.
        try {
          if (checkout) checkSwapCovers(due, await checkout.check(due), swap.receiveMin ?? 0n);
        } catch (error) {
          throw new SwapRefused(error instanceof Error ? error.message : CHANGED);
        }
        if (attempt && !attempt.canPay) throw new SwapRefused(CHANGED);
        return signed;
      },
      // Past the wait the swap reads as unconfirmed: its record still follows the signature that was sent.
      send: (signed, height) =>
        within(SHEET_WAIT.confirmingMs, (checkout?.send ?? sendAndConfirm)(signed, height), SWAP_UNKNOWN),
      onStep,
      rip: async () => {
        if (attempt && !attempt.canPay) return;
        if (!attempt) setOpen(false);
        // A Pack that stopped being the one pressed was never asked for: the sheet says no Pack was bought.
        if (!(await then())) setSwappedOnly(!attempt || attempt.canPay);
        else if (attempt) {
          attempt.finish();
          attempt.close();
        }
      },
      unknown: options.purpose === "pack" ? SWAP_UNKNOWN : SEAT_OPEN_UNKNOWN,
    });
    attempt?.finish();
    dispatch({
      type: "outcome",
      outcome: attempt && outcome.kind === "declined" ? { kind: "failed", words: DECLINED_SWAP } : outcome,
    });
  }, [state, wallet, options, payable, balances, open, attempt]);

  const sheet = (
    <TokenPaySheet
      open={open}
      purpose={options.purpose}
      payable={payable}
      swaps={options.purpose !== "pack" || options.swaps !== false}
      singleToken={!!onlyMint}
      state={attempt && swappedOnly && state.step === "done" ? { step: "paymentRequested" } : state}
      onPick={(mint) => void pick(mint)}
      ended={!!attempt}
      onBack={() => (onlyMint ? close() : dispatch({ type: "back" }))}
      onSwap={() => void swap()}
      onRetry={() => void load()}
      onClose={close}
    />
  );
  return { show, sheet, swappedOnly, forget };
}

/** Mounted once per payment attempt, independent of the visible Pack and creator revision. */
export function AttemptSheet(
  options: Extract<TokenPayOptions, { purpose: "pack" }> & { attempt: RipAttempt },
) {
  const [original] = useState(options);
  const { sheet, show } = useTokenPay(original);
  const request = options.attempt.sheet;
  useEffect(() => {
    if (request) show(request.due);
  }, [request, show]);
  return sheet;
}
