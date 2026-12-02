"use client";

import { useCallback, useReducer, useRef, useState } from "react";
import { sendAndConfirm } from "@/lib/chain";
import { playerCurrency } from "@/lib/localMoney";
import {
  formatTokenAmount,
  INITIAL_SHEET,
  type SheetState,
  SWAP_FAILED,
  type SwapPhase,
  sheetReduce,
  swapThenRip,
} from "@/lib/tokenPay";
import { quoteSwap, SWAP_RULES, SwapRefused, swapTransaction } from "@/lib/tokenSwap";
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

function TokenRows({
  report,
  refused,
  onPick,
}: {
  report: VerdictsReport;
  refused?: { mint: string; words: string };
  onPick: (mint: string) => void;
}) {
  if (report.tokens.length === 0)
    return <p className="muted">This wallet holds no other token with a market.</p>;
  return (
    <ul className="tp-rows">
      {report.tokens.map((t) => {
        const reason = refused?.mint === t.mint ? refused.words : t.reason;
        const can = t.verdict !== "cant-pay" && refused?.mint !== t.mint;
        const inside = (
          <>
            <span className="tp-row-top">
              <span className="tp-symbol">{t.symbol}</span>
              <span className="tp-value">{t.value}</span>
            </span>
            <span className={`tp-verdict ${t.verdict}`}>{VERDICT_WORDS[t.verdict]}</span>
            <span className="tp-reason">{reason}</span>
          </>
        );
        return (
          <li key={t.mint}>
            {can ? (
              <button type="button" className="tp-row" onClick={() => onPick(t.mint)}>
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
  state,
  onPick,
  onBack,
  onSwap,
  onRetry,
  onClose,
}: {
  open: boolean;
  state: SheetState;
  onPick: (mint: string) => void;
  onBack: () => void;
  onSwap: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const busy = state.step === "swapping";
  return (
    <Dialog open={open} title="Pay with another token" onClose={busy ? () => {} : onClose}>
      <div className="token-pay">
        <SheetBody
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

function Lead({ report }: { report: VerdictsReport }) {
  return (
    <p className="confirm-lead">
      You're {report.gap} short of this {report.dueLocal} pack. Swap a token you hold into USDC to cover it.
    </p>
  );
}

const TWO_APPROVALS =
  "Two approvals: first the swap into USDC, then the pack. If the swap goes through and the pack doesn't, the USDC stays in your wallet.";

function SheetBody({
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
          <p className="confirm-lead" aria-busy="true">
            <SkLine width="16em" />
          </p>
          <ul className="tp-rows" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <li key={i} className="tp-row off">
                <SkLine width="10em" />
                <SkLine width="14em" />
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
          <Lead report={state.report} />
          <p className="muted confirm-note">{TWO_APPROVALS}</p>
          {state.step === "quoting" ? (
            <p className="muted confirm-note" role="status">
              Asking for a swap quote for {state.token.symbol}.
            </p>
          ) : null}
          <TokenRows
            report={state.report}
            refused={state.step === "list" ? state.refused : undefined}
            onPick={onPick}
          />
          <Attribution report={state.report} />
          <div className="actions">
            <Button onClick={onClose}>Close</Button>
          </div>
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
          <p className="confirm-lead">
            Swap {token.symbol} for the {report.gap} you're short.
          </p>
          <dl className="sale-split confirm-rows">
            <div>
              <dt>You spend</dt>
              <dd>
                {quote.mode === "ExactOut" ? "At most " : ""}
                {spend} {token.symbol}
              </dd>
            </div>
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
              <dt>Pack price</dt>
              <dd>{report.dueLocal}</dd>
            </div>
          </dl>
          <p className="muted confirm-note">
            {token.cost ? `At CoinGecko's price the gap is about ${token.cost} of ${token.symbol}. ` : ""}
            {quote.mode === "ExactIn" ? "Anything above the gap stays in your wallet as USDC. " : ""}
            {quote.impact > THRESHOLDS.thinImpact
              ? `This sale moves its price ${(quote.impact * 100).toFixed(1)}%.`
              : ""}
          </p>
          <Attribution report={report} />
          <p className="muted confirm-note" role="status">
            {state.step === "quote" && state.note
              ? state.note
              : swapping
                ? PHASE_WORDS[state.phase]
                : TWO_APPROVALS}
          </p>
          <div className="actions">
            <Button variant="primary" onClick={onSwap} pending={swapping}>
              {swapping ? "Swapping" : `Swap ${token.symbol} and rip`}
            </Button>
            <Button disabled={swapping} onClick={onBack}>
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

/**
 * The sheet's state and its calls: the wallet's verdicts from Kasor's server, Jupiter's quote and transaction, the wallet's
 * signature, then `rip` (the Pack payment, as with USDC held). `rip` answers whether the Pack was bought.
 */
export function useTokenPay({ wallet, rip }: { wallet: AppWallet | undefined; rip: () => Promise<boolean> }) {
  const [state, dispatch] = useReducer(sheetReduce, INITIAL_SHEET);
  const [open, setOpen] = useState(false);
  /** The swap landed and the Pack was then not bought: the USDC is in the wallet, and Rip pays with it. */
  const [swappedOnly, setSwappedOnly] = useState(false);
  const reads = useRef(0);
  /** The Pack's price in USDC base units, from when the sheet opened. */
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

  /** Opens the sheet for an amount due in USDC base units: a Pack's price. */
  /** A new purchase has started: what the last swap left behind no longer needs saying. */
  const forget = useCallback(() => setSwappedOnly(false), []);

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
        const quote = await quoteSwap({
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
    [state],
  );

  const swap = useCallback(async () => {
    if (state.step !== "quote" || !wallet) return;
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
  }, [state, wallet, rip]);

  const sheet = (
    <TokenPaySheet
      open={open}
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
