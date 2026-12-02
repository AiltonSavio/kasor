"use client";

import { useCallback, useId, useReducer, useRef, useState } from "react";
import { sendAndConfirm } from "@/lib/chain";
import { playerCurrency } from "@/lib/localMoney";
import { formatUsdc } from "@/lib/money";
import {
  formatTokenAmount,
  INITIAL_SHEET,
  type SheetState,
  SWAP_FAILED,
  type SwapPhase,
  sheetReduce,
  swapThenRip,
} from "@/lib/tokenPay";
import { quoteSwap, SWAP_RULES, type SwapQuote, SwapRefused, swapTransaction } from "@/lib/tokenSwap";
import { THRESHOLDS } from "@/lib/tokenVerdict";
import type { AppWallet } from "@/lib/wallet/types";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { SkLine } from "./Skeletons";

const VERDICT_WORDS: Record<TokenVerdict["verdict"], string> = {
  "can-pay": "Can pay",
  "thin-market": "Thin market",
  "cant-pay": "Can't pay",
};
const USDC_DECIMALS = 6;
const PHASE_WORDS: Record<SwapPhase, string> = {
  preparing: "Preparing the swap.",
  approving: "Approve the swap in your wallet. The pack is the second approval.",
  confirming: "Swapping into USDC. The pack payment comes next.",
};
const UNREADABLE = "Your tokens can't be read right now. Try again in a minute.";
const NO_QUOTE = "No swap quote can be read right now. Try again in a moment.";

/**
 * CoinGecko's logo attribution (its brand guide): the official CoinGecko API lockup for dark grounds, unaltered, with "Data
 * powered by" beside it, linked to its API page.
 */
function Attribution({ report }: { report: VerdictsReport }) {
  return (
    <p className="tp-attribution">
      <a href={report.attribution.url} target="_blank" rel="noopener noreferrer">
        <span>Data powered by</span>
        {/* biome-ignore lint/performance/noImgElement: CoinGecko's own SVG lockup, drawn at its size and never optimised */}
        <img src="/coingecko-api.svg" alt="CoinGecko API" width={110} height={20} />
      </a>
    </p>
  );
}

/**
 * Under Rip when the wallet is short on mainnet (Astra R1): the USDC it holds and that any token pays the rest, after two small
 * overlapping marks, SOL and USDC, drawn here.
 */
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

/** A token's picture from CoinGecko, or its first letter on a plain disc where CoinGecko has none. */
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

/** The gap as one figure, with what is due (a pack's price, a Loan's debt) and the USDC held under it. */
function Gap({ report, purpose }: { report: VerdictsReport; purpose: Purpose }) {
  return (
    <div className="tp-gap">
      <p className="tp-gap-figure">{report.gap}</p>
      <p className="tp-gap-label">to cover</p>
      <p className="tp-gap-facts">
        {report.dueLocal} {WORDS[purpose].due} · {report.heldLocal} in USDC
      </p>
    </div>
  );
}

/**
 * The wallet's tokens as picker rows: picture, symbol and verdict, what is held and its value. A row that can pay, or whose
 * market is thin, is a button; one that can't pay is dimmed and says why.
 */
function TokenRows({
  report,
  refused,
  quoting,
  onPick,
}: {
  report: VerdictsReport;
  refused?: { mint: string; words: string };
  /** The token whose quote is being asked for. */
  quoting?: string;
  onPick: (mint: string) => void;
}) {
  if (report.tokens.length === 0) return <p className="muted">No other token in this wallet has a market.</p>;
  return (
    <ul className="tp-rows">
      {report.tokens.map((t) => {
        const refusal = refused?.mint === t.mint ? refused.words : undefined;
        const pickable = t.verdict !== "cant-pay" && !refusal;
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
              <span className="tp-amount">{formatTokenAmount(BigInt(t.amount), t.decimals, "down")}</span>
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

/**
 * Paying for a Pack with a token the wallet holds (ticket 112), mainnet only: the wallet's tokens with CoinGecko's verdict on
 * each, can pay first; then a pick's swap quote (what is spent at most, what USDC comes in at least, the most it can slip and
 * the Pack's price in the Player's currency); then two approvals, the swap and the Pack payment. A swap that does not land
 * pays nothing.
 */
export function TokenPaySheet({
  open,
  purpose = "pack",
  state,
  onPick,
  onBack,
  onSwap,
  onRetry,
  onClose,
}: {
  open: boolean;
  /** What the USDC pays for: a pack (two approvals) or a Loan's Repay (one). */
  purpose?: Purpose;
  state: SheetState;
  onPick: (mint: string) => void;
  onBack: () => void;
  onSwap: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const busy = state.step === "swapping";
  return (
    <Dialog open={open} title="Pay with a token you hold" onClose={busy ? () => {} : onClose}>
      <div className="token-pay">
        <SheetBody
          purpose={purpose}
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

export type Purpose = "pack" | "loan";

/**
 * The words that differ between a pack and a Loan. A pack's payment arrives signed by its seller, so the swap is its own
 * approval first; a Repay is built here, so the swap goes in front of it in one transaction (ticket 110).
 */
const WORDS: Record<Purpose, { due: string; row: string; approvals: string; verb: string }> = {
  pack: {
    due: "pack",
    row: "Pack",
    approvals:
      "Two approvals: first the swap, then the pack. If the pack fails after the swap, the USDC stays in your wallet.",
    verb: "rip",
  },
  loan: {
    due: "owed",
    row: "You owe",
    approvals: "One approval: the swap and the Repay go together. If either fails, neither happens.",
    verb: "repay",
  },
};

function SheetBody({
  purpose = "pack",
  state,
  onPick,
  onBack,
  onSwap,
  onRetry,
  onClose,
}: Omit<Parameters<typeof TokenPaySheet>[0], "open">) {
  switch (state.step) {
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
            onPick={onPick}
          />
          <Attribution report={state.report} />
        </>
      );
    case "quote":
    case "swapping": {
      const { token, quote, report } = state;
      const spend = formatTokenAmount(quote.spendMax, token.decimals, "up");
      const get = formatTokenAmount(quote.receiveMin, USDC_DECIMALS, "down");
      const swapping = state.step === "swapping";
      return (
        <>
          <div className="tp-spend">
            <p className="tp-spend-label">You spend</p>
            <p className="tp-spend-figure">
              <TokenIcon token={token} />
              <span>
                {spend} {token.symbol}
              </span>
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
                {get} USDC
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
          <Attribution report={report} />
          <p className="muted confirm-note" role="status">
            {state.step === "quote" && state.note
              ? state.note
              : swapping
                ? PHASE_WORDS[state.phase]
                : WORDS[purpose].approvals}
          </p>
          <div className="actions tp-actions">
            <Button variant="primary" onClick={onSwap} pending={swapping}>
              {swapping ? "Swapping" : `Swap ${token.symbol} and ${WORDS[purpose].verb}`}
            </Button>
            <Button variant="quiet" disabled={swapping} onClick={onBack}>
              Pick another token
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
            <Button variant="primary" onClick={onBack}>
              Pick another token
            </Button>
            <Button onClick={onClose}>Close</Button>
          </div>
        </>
      );
    case "unknown":
      return (
        <>
          <p className="error" role="alert">
            {state.words}
          </p>
          <div className="actions">
            <Button onClick={onClose}>Close</Button>
          </div>
        </>
      );
    case "done":
      return null;
  }
}

type QuoteInput = Parameters<typeof quoteSwap>[0];

type TokenPayOptions =
  /** `rip` answers whether the pack was bought. */
  | { purpose: "pack"; wallet: AppWallet | undefined; rip: () => Promise<boolean> }
  | {
      purpose: "loan";
      wallet: AppWallet | undefined;
      quote: (input: QuoteInput) => Promise<SwapQuote>;
      confirm: (quote: SwapQuote) => void;
    };

/**
 * The sheet's state and its calls: the wallet's verdicts from Kasor's server, then a quote for the token picked. For a pack,
 * Jupiter's transaction, the wallet's signature, then `rip` (two approvals). For a Loan (ticket 113), `quote` fits the swap
 * beside the Repay and `confirm` hands the quote to the Loan screen, whose Repay sends swap and Repay as one approval.
 */
export function useTokenPay(options: TokenPayOptions) {
  const { wallet } = options;
  const [state, dispatch] = useReducer(sheetReduce, INITIAL_SHEET);
  const [open, setOpen] = useState(false);
  /** The swap landed and the Pack was then not bought: the USDC is in the wallet, and Rip pays with it. */
  const [swappedOnly, setSwappedOnly] = useState(false);
  const reads = useRef(0);
  /** What is due in USDC base units (a pack's price, a Loan's debt), from when the sheet opened. */
  const due = useRef(0n);

  const load = useCallback(async () => {
    if (!wallet) return;
    const read = ++reads.current;
    dispatch({ type: "open" });
    const locale = navigator.language || "en-US";
    const q = new URLSearchParams({
      wallet: wallet.address,
      due: due.current.toString(),
      currency: playerCurrency(locale),
      locale,
    });
    try {
      const res = await fetch(`/api/tokens/verdicts?${q}`);
      const body = (await res.json().catch(() => ({}))) as VerdictsReport & { error?: string };
      if (read !== reads.current) return;
      if (res.ok) dispatch({ type: "loaded", report: body });
      else dispatch({ type: "unreadable", words: body.error ?? UNREADABLE });
    } catch {
      if (read === reads.current) dispatch({ type: "unreadable", words: UNREADABLE });
    }
  }, [wallet]);

  /** A new purchase has started: what the last swap left behind no longer needs saying. */
  const forget = useCallback(() => setSwappedOnly(false), []);

  /** Opens the sheet for an amount due in USDC base units: a pack's price or a Loan's debt. */
  const show = useCallback(
    (amount: bigint) => {
      due.current = amount;
      setSwappedOnly(false);
      setOpen(true);
      void load();
    },
    [load],
  );

  const pick = useCallback(
    async (mint: string) => {
      if (state.step !== "list" && state.step !== "quote") return;
      const token = state.report.tokens.find((t) => t.mint === mint);
      if (!token || token.verdict === "cant-pay") return;
      dispatch({ type: "pick", mint });
      try {
        const quote = await (options.purpose === "loan" ? options.quote : quoteSwap)({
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
    [state, options],
  );

  const swap = useCallback(async () => {
    if (state.step !== "quote" || !wallet) return;
    if (options.purpose === "loan") {
      setOpen(false);
      return options.confirm(state.quote);
    }
    const { rip } = options;
    dispatch({ type: "step", step: "preparing" });
    let built: Awaited<ReturnType<typeof swapTransaction>>;
    try {
      built = await swapTransaction(state.quote, wallet.address);
    } catch (e) {
      const words = e instanceof SwapRefused ? e.message : SWAP_FAILED;
      return dispatch({ type: "outcome", outcome: { kind: "failed", words } });
    }
    const outcome = await swapThenRip(built, {
      sign: (tx) => wallet.signTransaction(tx),
      send: sendAndConfirm,
      onStep: (step) => dispatch({ type: "step", step }),
      rip: async () => {
        setOpen(false);
        if (!(await rip())) setSwappedOnly(true);
      },
    });
    dispatch({ type: "outcome", outcome });
  }, [state, wallet, options]);

  const sheet = (
    <TokenPaySheet
      open={open}
      purpose={options.purpose}
      state={state}
      onPick={(mint) => void pick(mint)}
      onBack={() => dispatch({ type: "back" })}
      onSwap={() => void swap()}
      onRetry={() => void load()}
      onClose={() => setOpen(false)}
    />
  );
  return { show, sheet, swappedOnly, forget };
}
