import type { CheckoutLook, Deposit } from "@kasor/checkout";
import type { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { VerdictKind } from "@/lib/tokenVerdict";
import type { PackStuck } from "../packWait";
/** A checkout session as Kasor's window sees it: the server builds it, the window draws it. */

export type CheckoutTheme = { accent: string; background: string; text: string };
export type CheckoutCard = { address: string; name: string; imageUrl: string | null };
export type SessionState = "opened" | "paid" | "revealed" | "sold" | "kept" | "abandoned";

export type { Deposit };
export type RehearsedSwap = Deposit & { rehearsed: true };
export type SwapProof = { signature: string; rehearsed?: never } | { rehearsed: true; signature?: never };

/** The rest of a session's look, as the window draws it: what plays after payment, and the images as data URLs. */
export type WindowLook = Required<Pick<CheckoutLook, "ribbon" | "reveal">> &
  Pick<CheckoutLook, "packImage" | "cardBack">;

export type WindowSession = {
  id: string;
  state: SessionState;
  /** `theme` is the session's own colours: its App's look, else the registration's. */
  app: { id: string; name: string; theme: CheckoutTheme; depositToken?: string };
  packs: string[];
  look: WindowLook;
  returnUrl: string;
  wallet?: string;
  confirming?: { code: string; holdUntil?: number };
  pack?: { code: string; price?: string; signature: string | null };
  card?: CheckoutCard;
  sale?: { signature: string; amount: string };
  approval?: ApprovalWait;
  salePending?: string;
  swapPending?: string;
  swapUnverified?: true;
  /** The sale's USDC swapped into the app's deposit token, as read from the chain. */
  swap?: Deposit & { signature: string };
  rehearsalPending?: true;
  rehearsedSwap?: RehearsedSwap;
  continuedIn?: string;
};

/** A Player's own checkout for a token, with no App (ADR 0016): what her screen and the recovery list show. */
export type PublicSessionView = {
  id: string;
  kind: "public";
  state: SessionState;
  /** The token the sale is swapped into; null for USDC. */
  destination: string | null;
  wallet: string;
  source: "direct" | "page" | "button";
  packs: string[];
  pack?: { code: string; price?: string; signature: string | null };
  /** This Pack still has a live reservation or an accepted payment: no screen offers to pay again. */
  confirming?: { code: string; holdUntil?: number };
  card?: CheckoutCard;
  sale?: { signature: string; amount: string };
  approval?: ApprovalWait;
  salePending?: string;
  swap?: Deposit & { signature: string };
  rehearsalPending?: true;
  rehearsedSwap?: RehearsedSwap;
  swapPending?: string;
  /** A swap landed that could not be proven: no new swap is offered until Kasor has looked. */
  swapUnverified?: true;
  /** The Player kept the sale's USDC; a swap can still be asked for. */
  usdcKept?: true;
  /** Paid, and its Pack has not opened for a reason the buyer is told, with when the money comes back. */
  stuck?: PackStuck;
};

/** An earlier session of the same app whose pack this wallet paid for and has not finished. */
export type Waiting = { id: string; state: "paid" | "revealed"; card?: CheckoutCard };

/**
 * Where one of a wallet's Cards was bought: its checkout, the token it was bought for (null for USDC), and the creator's
 * page when there was one. A Card with no entry was bought on Kasor's own Packs.
 */
export type CardOrigin = {
  card: string;
  session: string;
  token: string | null;
  page: string | null;
  /** Told of one Card asked for, not in a wallet's list. */
  pull?: CardPull;
};
/** The wallet that pulled a Card and the Pack it came from, with the vault's label and insured value when kept. */
export type CardPull = { wallet: string; pack: string; rarity?: string; insuredValue?: number };

/** What a sale or a buyback is worth in an app's deposit token, at CoinGecko's price, and whether a swap into it may run. */
export type DepositQuote = {
  mint: string;
  symbol: string;
  image?: string;
  decimals: number;
  /** The token's base units the USDC is worth; "0" when it has no market. */
  amount: string;
  /** The USDC's worth in US dollars, as the window writes it. */
  value: string;
  verdict: VerdictKind;
  reason: string;
  attribution: typeof ATTRIBUTION;
};

export const STALE_APPROVAL = "This approval expired or was cancelled. Get a fresh price.";
export type ApprovalWait = { kind: "sale" | "swap"; seconds: number; asOf: number };
export function approvalWords(kind: ApprovalWait["kind"], seconds: number) {
  return `Another ${kind} approval is open. If your wallet shows no request, try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
}
