import { NETWORKS } from "../config";
import { soldDollars } from "../money";
import { cardCheckoutPath } from "../routes";
import { mintPath } from "../tokenPack/mintPath";
import type { CheckoutCard, PublicSessionView, SwapProof } from "./session";
import { depositOf, rehearses } from "./swapMode";

/** How a sold checkout ends with no swap to offer, or with the one that ran. */
export type JourneyEnding = "usdc" | "no-swaps-here" | "swap-checking" | "swapped";

type Payment = { paid?: { amount: bigint; signature: string | null } };

export type SaleReceipt = Payment & { card: CheckoutCard; sale: bigint; saleSignature: string };

/** Every step a Player's own token checkout can show, as data: the screen draws it, the fixtures are literals of it. */
export type JourneyScreen =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "pay" }
  | { kind: "confirming" }
  | { kind: "opening" }
  | { kind: "reveal"; card: CheckoutCard; buyback: bigint | undefined; canDecide: boolean }
  | { kind: "selling"; card: CheckoutCard; signature: string }
  /** `usdcKept`: she chose to keep the USDC; the swap is still offered. */
  | ({ kind: "swap"; canDecide: boolean; usdcKept: boolean } & SaleReceipt)
  | ({ kind: "swapping" } & SaleReceipt)
  | ({
      kind: "done";
      ending: JourneyEnding;
      swap?: SwapProof & { amount: bigint; decimals: number };
    } & SaleReceipt)
  /** `sell`: a token checkout's kept Card may still be sold through it, for the token or USDC (not a USDC checkout's). */
  | ({ kind: "kept"; card: CheckoutCard; buyback?: bigint; sell?: { canDecide: boolean } } & Payment);

export type JourneyInput = {
  session: PublicSessionView | undefined;
  /** This device holds the session's secret: only it may sell, keep or swap. */
  holdsSecret: boolean;
  /** This visit's ownership read found the revealed Card in the checkout wallet (Sell reads it again before signing). */
  cardHeld?: boolean;
  /** Sales are swapped on this network (mainnet). */
  swapsLive: boolean;
  buyback?: bigint;
  failed?: string;
};

export const TIMED_OUT =
  "This checkout timed out before its Pack was paid. Open a new one from the token's Packs.";

/** Which step the Player's token checkout shows, from the session the server read and what this device holds. */
export function journeyScreen({
  session,
  holdsSecret,
  cardHeld,
  swapsLive,
  buyback,
  failed,
}: JourneyInput): JourneyScreen {
  if (failed) return { kind: "failed", message: failed };
  if (!session) return { kind: "loading" };
  const { card, pack } = session;
  const payment = pack?.price ? { paid: { amount: BigInt(pack.price), signature: pack.signature } } : {};
  switch (session.state) {
    case "opened":
      return session.confirming ? { kind: "confirming" } : { kind: "pay" };
    case "paid":
      return { kind: "opening" };
    case "abandoned":
      return { kind: "failed", message: TIMED_OUT };
    case "kept":
      if (!card) return { kind: "loading" };
      if (session.salePending) return { kind: "selling", card, signature: session.salePending };
      return {
        kind: "kept",
        card,
        buyback,
        ...payment,
        ...(session.destination !== null ? { sell: { canDecide: holdsSecret && cardHeld === true } } : {}),
      };
    case "revealed":
      if (!card) return { kind: "loading" };
      if (session.salePending) return { kind: "selling", card, signature: session.salePending };
      return { kind: "reveal", card, buyback, canDecide: holdsSecret && cardHeld === true };
    case "sold": {
      if (!card || !session.sale) return { kind: "loading" };
      const sale = BigInt(session.sale.amount);
      const saleSignature = session.sale.signature;
      const receipt = { card, sale, saleSignature, ...payment };
      const done = (ending: JourneyEnding) => ({ kind: "done" as const, ending, ...receipt });
      if (session.swap)
        return {
          ...done("swapped"),
          swap: {
            signature: session.swap.signature,
            amount: BigInt(session.swap.amount),
            decimals: session.swap.decimals,
          },
        };
      if (session.destination === null) return done("usdc");
      const recorded = session.rehearsedSwap;
      if (!swapsLive && rehearses() && recorded?.rehearsed && recorded.mint === session.destination)
        return {
          ...done("swapped"),
          swap: { rehearsed: true, amount: BigInt(recorded.amount), decimals: recorded.decimals },
        };
      if (session.rehearsalPending) return { kind: "swapping", ...receipt };
      if (!swapsLive) return done("no-swaps-here");
      if (session.swapUnverified) return done("swap-checking");
      if (session.swapPending) return { kind: "swapping", ...receipt };
      return { kind: "swap", ...receipt, canDecide: holdsSecret, usdcKept: session.usdcKept === true };
    }
  }
}

/**
 * The way back into a checkout: the Card's screen with its choices or receipt once the Card is known, else the token
 * page with the Pack chosen, which waits in place for the Pack to open.
 */
export function checkoutReturnPath(s: PublicSessionView, code: string): string {
  if (s.card) return cardCheckoutPath(s.card.address, s.id);
  return mintPath(s.destination ?? NETWORKS.mainnet.usdcMint, code, { session: s.id });
}

/** One unfinished checkout on Your Cards: what it waits for, and the way back into it. */
export function unfinishedCheckout(s: PublicSessionView): { text: string; href: string } | undefined {
  if (s.state === "sold" && depositOf(s)) return undefined;
  // Its Purchase's own notice says why it has not opened, when the money comes back and links the payment.
  if (s.state === "paid" && s.stuck) return undefined;
  const code = s.pack?.code ?? s.confirming?.code;
  if (!code) return undefined;
  const href = checkoutReturnPath(s, code);
  const text =
    s.state === "opened"
      ? "Your payment for a Pack is confirming."
      : s.state === "paid"
        ? "Your Pack is paid for and opening."
        : s.state === "revealed"
          ? s.salePending
            ? `Checking the sale of ${s.card?.name ?? "your Card"}.`
            : `${s.card?.name ?? "Your Card"} waits: keep it or sell it.`
          : s.state === "sold" && s.sale
            ? `Sold for ${soldDollars(BigInt(s.sale.amount))}: its USDC waits for the swap into your token.`
            : undefined;
  return text ? { text, href } : undefined;
}
