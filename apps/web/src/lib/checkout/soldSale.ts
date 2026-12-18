import { soldUsdc } from "../money";
import type { SellFor } from "./sellFor";
import type { SwapProof } from "./session";
import { rehearses } from "./swapMode";
import type { JourneyScreen } from "./tokenJourney";

export type SoldGot =
  | { kind: "usdc" }
  | ({ kind: "token"; amount: bigint; decimals: number } & SwapProof)
  | { kind: "usdc-left" }
  | { kind: "swap-offered" }
  | { kind: "swapping" }
  /** The swap landed but what it paid cannot be proven: Kasor makes no other, and names no amount. */
  | { kind: "swap-unconfirmed" };

/** The token a Card was bought with, as its sale names it: the mint and ticker always, its name and logo when read. */
export type SoldToken = { mint: string; symbol: string; name?: string; image?: string };

/** What she received, large: the sale's USDC as words, or an amount of the token for its icon to follow. */
export type Received = { usdc: string } | { amount: bigint; decimals: number };

/** `token`: the token the Card was bought with, where she rips next; absent on a USDC Purchase or while it is read. */
export type SoldSale = {
  usdc: bigint;
  saleSignature: string;
  got: SoldGot;
  token?: SoldToken;
  /** What the Pack cost, shown beside the token it was bought on. */
  packPaid?: bigint;
};

/** The sold screen's facts for a checkout's sale; undefined while the Card is not sold. */
export function soldSale({
  journey,
  chosen,
  token,
}: {
  journey: JourneyScreen;
  /** Which Sell this device pressed, also after a reload; undefined when it does not know. */
  chosen: SellFor | undefined;
  token?: SoldToken;
}): SoldSale | undefined {
  if (journey.kind !== "swap" && journey.kind !== "swapping" && journey.kind !== "done") return undefined;
  const sold = {
    usdc: journey.sale,
    saleSignature: journey.saleSignature,
    ...(journey.paid ? { packPaid: journey.paid.amount } : {}),
  };
  const got = ((): SoldGot => {
    switch (journey.kind) {
      case "swapping":
        return { kind: "swapping" };
      case "swap":
        // Sell for USDC keeps the USDC by itself: no swap waits for her meanwhile.
        if (!journey.usdcKept) return chosen === "usdc" ? { kind: "usdc" } : { kind: "swap-offered" };
        return chosen === "token" ? { kind: "usdc-left" } : { kind: "usdc" };
      case "done":
        switch (journey.ending) {
          case "swapped":
            if (journey.swap?.rehearsed && !rehearses()) return { kind: "usdc" };
            return journey.swap ? { kind: "token", ...journey.swap } : { kind: "swapping" };
          case "swap-checking":
            return { kind: "swap-unconfirmed" };
          case "no-swaps-here":
          case "usdc":
            return { kind: "usdc" };
        }
    }
  })();
  return { ...sold, got, ...(token ? { token } : {}) };
}

export const unresolvedSwapWords = (symbol: string) =>
  `The swap into ${symbol} could not be confirmed. Check your wallet; no other swap is made for this sale.`;

/** The sold screen's words: what she got, large, and the line under it. */
export function soldWords(sale: SoldSale): { headline?: Received; under?: string } {
  const symbol = sale.token?.symbol ?? "the token";
  const usdc = soldUsdc(sale.usdc);
  const paid = { headline: { usdc } };
  const { got } = sale;
  switch (got.kind) {
    case "token":
      return { headline: { amount: got.amount, decimals: got.decimals }, under: `From ${usdc}` };
    case "usdc":
      return paid;
    case "usdc-left":
      return { ...paid, under: `You kept the USDC. No swap into ${symbol} was made.` };
    case "swap-offered":
      // Also after a swap the chain refused or let expire: the sale's USDC never left her wallet.
      return { ...paid, under: `Your USDC is in your wallet. The swap into ${symbol} waits for you.` };
    case "swapping":
      return { ...paid, under: `On its way into ${symbol}.` };
    case "swap-unconfirmed":
      return {
        under: unresolvedSwapWords(symbol),
      };
  }
}
