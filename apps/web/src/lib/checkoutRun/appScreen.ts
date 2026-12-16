import { type CheckoutScene, type cardFacts, checkoutScene } from "../checkout/look";
import type { OfferedPack } from "../checkout/offer";
import type { CheckoutCard, DepositQuote, Waiting } from "../checkout/session";
import { depositOf } from "../checkout/swapMode";
import type { shortSwap } from "./afterSale";
import type { AppNotice, AppState } from "./app";
import { journeyScreen } from "./journey";
import { CHECKING_PAYMENT, declinedHold, PACK_OPENING } from "./words";

export type ApprovalTerms = {
  amount: bigint;
  decimals: number;
  symbol: string;
  twoApprovals: boolean;
  solNeedLamports?: number;
};
export type DepositShown = DepositQuote | "reading";
export type SwapShown = { busy?: string; error?: AppNotice; done?: { amount: bigint; decimals: number } };
export type AppFacts = {
  cardFacts?: ReturnType<typeof cardFacts>;
  failed?: string;
  readProblem?: string;
  packs?: OfferedPack[];
  packError?: string;
  wallet?: { name: string; balance: bigint | undefined; adding: boolean };
  waiting?: Waiting;
  swappedOnly?: boolean;
  buyback?: bigint;
  priceError?: string;
  retryDeposit?: () => void;
  deposit?: DepositShown;
};
export type CheckoutScreen =
  | { kind: "loading" }
  | { kind: "retry"; busy: boolean; message?: string }
  | { kind: "failed"; message: string }
  | {
      kind: "packs";
      seal?: CheckoutScene["seal"];
      packs: OfferedPack[];
      wallet: { name: string; balance: bigint | undefined; adding: boolean } | undefined;
      error?: AppNotice;
      hint?: string;
    }
  | { kind: "waiting"; error?: AppNotice; card: CheckoutCard | undefined }
  | { kind: "opening"; message: string }
  | { kind: "review"; card: CheckoutCard; facts: Exclude<ReturnType<typeof cardFacts>, "unread"> }
  | {
      kind: "reveal";
      facts?: ReturnType<typeof cardFacts>;
      card: CheckoutCard;
      buyback: bigint | undefined;
      short?: ReturnType<typeof shortSwap>;
      terms?: ApprovalTerms;
      busy?: "selling" | "keeping";
      error?: AppNotice;
      deposit?: DepositShown;
    }
  | {
      kind: "sold";
      card: CheckoutCard;
      amount: bigint;
      terms?: ApprovalTerms;
      deposit?: DepositShown;
      priceFailed?: boolean;
      returned?: boolean;
      short?: ReturnType<typeof shortSwap>;
      swap?: SwapShown;
    }
  | { kind: "kept"; card: CheckoutCard };

const REVIEW = "We are checking this transaction by hand. You do not need to approve it again.";
export function appJourney(session: AppState["session"], swapsLive: boolean) {
  return journeyScreen({ session, holdsSecret: false, swapsLive, cardHeld: true });
}
export function appScreen(state: AppState, f: AppFacts, live: boolean): CheckoutScreen {
  const { session: s, notice, busy, quote } = state;
  if (f.failed) return { kind: "failed", message: f.failed };
  if (f.readProblem && (!s || s.state === "paid" || s.state === "opened"))
    return { kind: "opening", message: f.readProblem };
  if (!s) return { kind: "loading" };
  if (s.swapUnverified) return { kind: "opening", message: REVIEW };
  if (state.checkAgain)
    return {
      kind: "retry",
      busy: !!busy,
      message: state.checkAgain === "register" && typeof notice === "string" ? notice : undefined,
    };
  const step = appJourney(s, live);
  const deposit = f.deposit;
  const short = busy ? undefined : quote?.short;
  const terms: ApprovalTerms | undefined = busy
    ? undefined
    : state.plainRefund !== undefined
      ? { amount: state.plainRefund, decimals: 6, symbol: "USDC", twoApprovals: true }
      : quote
        ? {
            amount: quote.quote.minOut,
            decimals: quote.decimals,
            symbol: quote.symbol,
            twoApprovals: !!state.twoApprovals && quote.action === "sell",
            solNeedLamports: quote.solNeedLamports,
          }
        : undefined;
  switch (step.kind) {
    case "loading":
      return step;
    case "failed":
      return s.continuedIn
        ? { kind: "loading" }
        : { kind: "failed", message: `This checkout timed out. Open it again from ${s.app.name}.` };
    case "pay":
      if (state.stillOpening)
        return {
          kind: "opening",
          message: "Your pack is still opening. Your Card shows here once it lands.",
        };
      if (f.waiting && !state.skipped) return { kind: "waiting", card: f.waiting.card, error: notice };
      if (!f.packs && !f.packError) return { kind: "loading" };
      return {
        kind: "packs",
        seal: checkoutScene(s.look, s.app).seal,
        packs: f.packs ?? [],
        wallet: f.wallet,
        error: notice ?? f.packError,
        hint: f.swappedOnly
          ? "Your swap went through, so the USDC is in your wallet. Rip pays with it."
          : undefined,
      };
    case "confirming":
      return { kind: "opening", message: declinedHold(notice, s.confirming?.holdUntil) ?? CHECKING_PAYMENT };
    case "opening":
      return { kind: "opening", message: PACK_OPENING };
    case "selling":
      return { kind: "opening", message: "Checking the sale of your Card…" };
    case "kept":
      return { kind: "kept", card: step.card };
    case "reveal": {
      const look = checkoutScene(s.look, s.app);
      const facts = look.facts ? (f.cardFacts ?? "reading") : undefined;
      if (state.reviewing && look.review && facts)
        return { kind: "review", card: step.card, facts: facts === "unread" ? [] : facts };
      return {
        facts,
        kind: "reveal",
        card: step.card,
        buyback: state.revisedPrice ?? f.buyback,
        short,
        busy: busy === "keeping" || busy === "selling" ? busy : undefined,
        error: notice ?? f.priceError,
        deposit,
        terms,
      };
    }
    case "swap":
    case "swapping":
    case "done": {
      const result = depositOf(s);
      const symbol = deposit && deposit !== "reading" ? deposit.symbol : "the deposit token";
      const swap =
        step.kind === "swapping" || s.swapPending
          ? { busy: `Swapping into ${symbol}. This takes a few seconds.` }
          : result
            ? { done: { amount: BigInt(result.amount), decimals: result.decimals } }
            : busy
              ? {
                  busy:
                    busy === "swapping"
                      ? "Approve the swap in your wallet."
                      : "Getting a quote for the swap.",
                }
              : notice && !state.returned
                ? { error: notice }
                : undefined;
      return {
        kind: "sold",
        card: step.card,
        amount: step.sale,
        short,
        returned: state.returned,
        priceFailed: !state.returned && step.kind === "swap" && !deposit,
        deposit: (step.kind === "done" || state.returned) && !result ? undefined : deposit,
        swap,
        terms,
      };
    }
  }
}
