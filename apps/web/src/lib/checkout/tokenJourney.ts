import { NETWORKS } from "../config";
import { formatCents } from "../money";
import { tokenBuyPath } from "../routes";
import type { CheckoutCard, PublicSessionView } from "./session";

/** How a sold checkout ends with no swap to offer, or with the one that ran. */
export type JourneyEnding = "usdc" | "no-swaps-here" | "swap-checking" | "swapped";

/** Every step a Player's own token checkout can show, as data: the screen draws it, the fixtures are literals of it. */
export type JourneyScreen =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "pay" }
  | { kind: "confirming" }
  | { kind: "opening" }
  | { kind: "reveal"; card: CheckoutCard; buyback: bigint | undefined; canDecide: boolean }
  | { kind: "selling"; card: CheckoutCard }
  /** `usdcKept`: she chose to keep the USDC; the swap is still offered. */
  | { kind: "swap"; card: CheckoutCard; sale: bigint; canDecide: boolean; usdcKept: boolean }
  | { kind: "swapping"; sale: bigint }
  | {
      kind: "done";
      card: CheckoutCard;
      sale: bigint;
      ending: JourneyEnding;
      swap?: { signature: string; amount: bigint; decimals: number };
      /** What the Pack cost and its payment, when the purchase names them. */
      paid?: { amount: bigint; signature: string | null };
      saleSignature: string;
    }
  | { kind: "kept"; card: CheckoutCard };

export type JourneyInput = {
  session: PublicSessionView | undefined;
  /** This device holds the session's secret: only it may sell, keep or swap. */
  holdsSecret: boolean;
  /** Sales are swapped on this network (mainnet). */
  swapsLive: boolean;
  buyback?: bigint;
  failed?: string;
};

const TIMED_OUT = "This checkout timed out before its Pack was paid. Open a new one from the token's Packs.";

/** Which step the Player's token checkout shows, from the session the server read and what this device holds. */
export function journeyScreen({
  session,
  holdsSecret,
  swapsLive,
  buyback,
  failed,
}: JourneyInput): JourneyScreen {
  if (failed) return { kind: "failed", message: failed };
  if (!session) return { kind: "loading" };
  const { card } = session;
  switch (session.state) {
    case "opened":
      return session.confirming ? { kind: "confirming" } : { kind: "pay" };
    case "paid":
      return { kind: "opening" };
    case "abandoned":
      return { kind: "failed", message: TIMED_OUT };
    case "kept":
      return card ? { kind: "kept", card } : { kind: "loading" };
    case "revealed":
      if (!card) return { kind: "loading" };
      if (session.salePending) return { kind: "selling", card };
      return { kind: "reveal", card, buyback, canDecide: holdsSecret };
    case "sold": {
      if (!card || !session.sale) return { kind: "loading" };
      const sale = BigInt(session.sale.amount);
      const saleSignature = session.sale.signature;
      const { pack } = session;
      const done = (ending: JourneyEnding) => ({
        kind: "done" as const,
        card,
        sale,
        ending,
        saleSignature,
        ...(pack?.price ? { paid: { amount: BigInt(pack.price), signature: pack.signature } } : {}),
      });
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
      if (!swapsLive) return done("no-swaps-here");
      if (session.swapUnverified) return done("swap-checking");
      if (session.swapPending) return { kind: "swapping", sale };
      return { kind: "swap", card, sale, canDecide: holdsSecret, usdcKept: session.usdcKept === true };
    }
  }
}

/** One unfinished checkout on Your Cards: what it waits for, and the way back into it. */
export function unfinishedCheckout(s: PublicSessionView): { text: string; href: string } | undefined {
  const code = s.pack?.code ?? s.confirming?.code;
  if (!code) return undefined;
  const href = `${tokenBuyPath(s.destination ?? NETWORKS.mainnet.usdcMint, code)}?session=${s.id}`;
  const text =
    s.state === "opened"
      ? "Your payment for a Pack is confirming."
      : s.state === "paid"
        ? "Your Pack is paid for and opening."
        : s.state === "revealed"
          ? `${s.card?.name ?? "Your Card"} waits: keep it or sell it.`
          : s.state === "sold" && s.sale
            ? `Sold for ${formatCents(BigInt(s.sale.amount))}: its USDC waits for the swap into your token.`
            : undefined;
  return text ? { text, href } : undefined;
}
