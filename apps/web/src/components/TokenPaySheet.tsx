"use client";

import { address } from "@solana/kit";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useReducer, useRef, useState } from "react";
import { CoinGeckoWords } from "@/components/tokens/CoinGeckoLink";
import { sendAndConfirm } from "@/lib/chain";
import { CHANGED, checkedInput, checkInputQuote } from "@/lib/checkout/payment";
import type { RipAttempt } from "@/lib/checkoutRun/ripAttempt";
import { tokenVerdictsRead, UNREADABLE } from "@/lib/data/tokenVerdicts";
import { formatCents, formatExact, formatShortfall, formatUsdc } from "@/lib/money";
import { fitSeatQuote, seatTransaction } from "@/lib/packSplit/tokenSeat";
import type { SplitSummary } from "@/lib/packSplit/types";
import { tokenFigure } from "@/lib/tokenAmount";
import {
  DECLINED_SWAP,
  INITIAL_SHEET,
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
import { quoteSwap, SWAP_RULES, type SwapQuote, SwapRefused, swapTransaction } from "@/lib/tokenSwap";
import { THRESHOLDS } from "@/lib/tokenVerdict";
import type { AppWallet } from "@/lib/wallet/types";
import { within } from "@/lib/within";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { SkLine } from "./Skeletons";
import { TokenAmount } from "./TokenAmount";

const VERDICT_WORDS: Record<TokenVerdict["verdict"], string> = {
  "can-pay": "Can pay",
  "thin-market": "Thin market",
  "cant-pay": "Can't pay",
};
const PHASE_WORDS: Record<Purpose, Record<SwapPhase, string>> = {
  pack: {
    preparing: "Preparing the swap.",
    approving: "Approve the swap in your wallet. The pack is the second approval.",
    confirming: "Swapping into USDC. The pack payment comes next.",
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
const NO_QUOTE = "No swap quote can be read right now. Try again in a moment.";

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
  refused?: { mint: string; words: string };
  quoting?: string;
  /** Off on devnet: each token's verdict shows, and none can be picked. */
  swaps: boolean;
  onPick: (mint: string) => void;
}) {
  if (report.tokens.length === 0) return <p className="muted">No other token in this wallet has a market.</p>;
  return (
    <ul className="tp-rows">
      {report.tokens.map((t) => {
        const refusal = refused?.mint === t.mint ? refused.words : undefined;
        const pickable = swaps && t.verdict !== "cant-pay" && !refusal;
        const reason = refusal ?? (t.verdict === "cant-pay" ? t.reason : undefined);
        const inside = (
          <>
            <TokenIcon token={t} />
            <span className="tp-name">
              <span className="tp-symbol">{t.symbol}</span>
              <span className={`tp-verdict ${t.verdict}`}>
                {quoting === t.mint ? "Getting a quote" : VERDICT_WORDS[t.verdict]}
              </span>
            </span>
            <span className="tp-held">
              <span className="tp-amount">{tokenFigure(BigInt(t.amount), t.decimals)}</span>
              <span className="tp-value">{t.value}</span>
            </span>
            {reason ? <span className="tp-reason">{reason}</span> : null}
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
  outputSymbol,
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
  outputSymbol?: string;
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
          outputSymbol={outputSymbol}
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

export type Purpose = "pack" | "loan" | "seat" | "seat-open";

const SEAT_WORDS = { title: "Pay your seat with a token", due: "seat", row: "Your seat", verb: "take seat" };
const WORDS: Record<Purpose, { title: string; due: string; row: string; approvals: string; verb: string }> = {
  pack: {
    title: "Pay with a token you hold",
    due: "pack",
    row: "Pack",
    approvals:
      "Two approvals: first the swap, then the pack. If the pack fails after the swap, the USDC stays in your wallet.",
    verb: "rip",
  },
  loan: {
    title: "Pay with a token you hold",
    due: "owed",
    row: "You owe",
    approvals: "One approval: the swap and the Repay go together. If either fails, neither happens.",
    verb: "repay",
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

function SheetBody({
  purpose = "pack",
  payable = true,
  swaps = true,
  outputSymbol,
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
          <p className="error" role="alert">
            {state.words}
          </p>
          <div className="actions">
            <Button variant="primary" onClick={onRetry}>
              Try again
            </Button>
            <Button onClick={onClose}>Close</Button>
          </div>
        </>
      );
    case "list":
    case "quoting":
      return (
        <>
          <Gap report={state.report} purpose={purpose} />
          <TokenRows
            report={state.report}
            refused={state.step === "list" ? state.refused : undefined}
            quoting={state.step === "quoting" ? state.token.mint : undefined}
            swaps={swaps}
            onPick={onPick}
          />
          {swaps ? null : (
            <p className="muted confirm-note" role="status">
              Pay for this Pack in USDC.
            </p>
          )}
          <CoinGeckoWords />
        </>
      );
    case "quote":
    case "swapping": {
      const { token, quote, report } = state;
      const swapping = state.step === "swapping";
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
          {quote.mode === "ExactIn" || quote.impact > THRESHOLDS.thinImpact ? (
            <p className="muted confirm-note">
              {quote.mode === "ExactIn" ? "Anything above the gap stays in your wallet as USDC. " : ""}
              {quote.impact > THRESHOLDS.thinImpact
                ? `This sale moves its price ${(quote.impact * 100).toFixed(1)}%.`
                : ""}
            </p>
          ) : null}
          {outputSymbol ? (
            <p className="muted confirm-note">
              {singleToken && (
                <>
                  This swap costs a swap fee and SOL for the network. The Pack payment uses{" "}
                  {formatExact(BigInt(report.due) - BigInt(report.short))} from your existing balance.{" "}
                </>
              )}
              After Reveal, keep the Card or sell for USDC. Swapping that USDC into {outputSymbol} costs a
              second swap fee plus SOL for the network. The amount depends on the Card. Review the quote
              before approving, with up to {SWAP_RULES.slippageBps / 100}% slippage.
            </p>
          ) : null}
          <CoinGeckoWords />
          <p className="muted confirm-note" role="status">
            {!payable
              ? "Pay for this seat in USDC."
              : state.step === "quote" && state.note
                ? state.note
                : swapping
                  ? PHASE_WORDS[purpose][state.phase]
                  : WORDS[purpose].approvals}
          </p>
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
          <p className="error" role="alert">
            {state.words}
          </p>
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
          <p className="tp-unknown" role="alert">
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M12 6v6l4 2" />
            </svg>
            {state.words}
          </p>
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
      rip: () => Promise<boolean>;
      swaps?: boolean;
      /**
       * A checkout's own guards: `check` throws unless the Pack and the shortfall are still the ones the quote was
       * shown for, and the swap is then quoted again and compared before the wallet is asked. `send` records the swap.
       */
      checkout?: {
        onlyMint?: string;
        outputSymbol?: string;
        check: (due: bigint, short: bigint) => Promise<void>;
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
      if (!onlyMint) return report;
      const tokens = report.tokens.filter((t) => t.mint === onlyMint);
      if (!tokens.length && (report.incomplete !== false || report.notListed !== 0))
        throw new SwapRefused(UNREADABLE);
      return { ...report, tokens };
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
        const quote = await quoteFor({
          inputMint: mint,
          spendable: BigInt(token.amount),
          short: BigInt(state.report.short),
          estimate: BigInt(token.spend ?? "0"),
        });
        dispatch({ type: "quoted", mint, quote });
      } catch (e) {
        dispatch({ type: "refused", mint, words: e instanceof SwapRefused ? e.message : NO_QUOTE });
      }
    },
    [state, options, wallet],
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
    let built: Awaited<ReturnType<typeof swapTransaction>>;
    const prepare = async () => {
      let quote = state.quote;
      if (checkout) {
        await checkout.check(BigInt(state.report.due), BigInt(state.report.short));
        const report = await balances(wallet);
        const mint = state.token.mint;
        const token = checkedInput(state.report, mint, report);
        quote = await quoteSwap({
          inputMint: mint,
          spendable: BigInt(token.amount),
          short: BigInt(report.short),
          estimate: BigInt(token.spend ?? "0"),
        });
        checkInputQuote({ report: state.report, mint, quote: state.quote }, report, quote);
      }
      return swapTransaction(quote, wallet.address);
    };
    try {
      // Nothing is asked of the wallet until this ends, and a slow read never holds the sheet shut.
      built = await within(SHEET_WAIT.preparingMs, prepare(), SWAP_SLOW);
    } catch (e) {
      if (attempt?.cancelled) return;
      attempt?.finish();
      const named = e instanceof SwapRefused || (e instanceof Error && (checkout || e.message === SWAP_SLOW));
      const words = named ? e.message : SWAP_FAILED;
      return dispatch({ type: "outcome", outcome: { kind: "failed", words } });
    }
    if (attempt && !attempt.approve()) return;
    const outcome = await swapThenRip(built, {
      async sign(tx) {
        const signed = await wallet.signTransaction(tx);
        // The Pack, the balance or the wallet may have changed while the wallet was asked, and a tab hidden behind a
        // wallet app shows an old list: a fresh check decides whether the answer is sent.
        try {
          await checkout?.check(BigInt(state.report.due), BigInt(state.report.short));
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
      outputSymbol={options.purpose === "pack" ? options.checkout?.outputSymbol : undefined}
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
