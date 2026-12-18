import type { CheckoutCard, PublicSessionView, SwapProof, WindowSession } from "../checkout/session";
import { rehearses } from "../checkout/swapMode";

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
  session: PublicSessionView | WindowSession | undefined;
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
  const authorized = "app" in session || holdsSecret;
  const destination = "app" in session ? (session.app.depositToken ?? null) : session.destination;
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
        ...(!("app" in session) && destination !== null
          ? { sell: { canDecide: authorized && cardHeld === true } }
          : {}),
      };
    case "revealed":
      if (!card) return { kind: "loading" };
      if (session.salePending) return { kind: "selling", card, signature: session.salePending };
      return { kind: "reveal", card, buyback, canDecide: authorized && cardHeld === true };
    case "sold": {
      if (!card || !session.sale) return { kind: "loading" };
      const sale = BigInt(session.sale.amount);
      const saleSignature = session.sale.signature;
      const receipt = { card, sale, saleSignature, ...payment };
      const done = (ending: JourneyEnding) => ({ kind: "done" as const, ending, ...receipt });
      if (session.swapUnverified) return done("swap-checking");
      if (session.swap)
        return {
          ...done("swapped"),
          swap: {
            signature: session.swap.signature,
            amount: BigInt(session.swap.amount),
            decimals: session.swap.decimals,
          },
        };
      if (destination === null) return done("usdc");
      const recorded = session.rehearsedSwap;
      if (!swapsLive && rehearses() && recorded?.rehearsed && recorded.mint === destination)
        return {
          ...done("swapped"),
          swap: { rehearsed: true, amount: BigInt(recorded.amount), decimals: recorded.decimals },
        };
      if (session.rehearsalPending) return { kind: "swapping", ...receipt };
      if (!swapsLive) return done("no-swaps-here");
      if (session.swapPending) return { kind: "swapping", ...receipt };
      return {
        kind: "swap",
        ...receipt,
        canDecide: authorized,
        usdcKept: "usdcKept" in session && session.usdcKept === true,
      };
    }
  }
}
