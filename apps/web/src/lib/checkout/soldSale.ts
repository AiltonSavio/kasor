import { usdc } from "../money";
import { exactToken } from "../tokenAmount";
import { type SellFor, type TokenUnits, worthLine } from "./sellFor";
import type { JourneyScreen } from "./tokenJourney";

/**
 * What she got from a Card sold through its checkout: the sale's USDC always arrives first. "token": the swap delivered
 * the token. "worth": devnet sold for USDC after Sell for the token, so the token is only what the USDC is worth, never
 * what arrived. "usdc-left": she asked for the token, then kept the USDC (she declined the swap), so no swap was made.
 */
export type SoldGot =
  | { kind: "usdc" }
  | { kind: "token"; amount: bigint; decimals: number; signature: string }
  | { kind: "worth"; about?: TokenUnits }
  | { kind: "usdc-left" }
  | { kind: "swap-offered" }
  | { kind: "swapping" };

/** `token`: the token the Card was bought with, where she rips next; absent on a USDC Purchase or while it is read. */
export type SoldSale = {
  usdc: bigint;
  saleSignature: string;
  got: SoldGot;
  token?: { mint: string; symbol: string };
  /** What the Pack cost, shown beside the token it was bought on. */
  packPaid?: bigint;
};

/** The sold screen's facts for a checkout's sale; undefined while the Card is not sold. */
export function soldSale({
  journey,
  chosen,
  worth,
  token,
}: {
  journey: JourneyScreen;
  /** Which Sell this device pressed, also after a reload; undefined when it does not know. */
  chosen: SellFor | undefined;
  /** The sale's USDC in the token at CoinGecko's price. */
  worth: TokenUnits | undefined;
  token?: { mint: string; symbol: string };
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
            return journey.swap ? { kind: "token", ...journey.swap } : { kind: "swapping" };
          case "swap-checking":
            return { kind: "swapping" };
          case "no-swaps-here":
            return chosen === "token"
              ? { kind: "worth", ...(worth ? { about: worth } : {}) }
              : { kind: "usdc" };
          case "usdc":
            return { kind: "usdc" };
        }
    }
  })();
  return { ...sold, got, ...(token ? { token } : {}) };
}

/** The sold screen's words: what she got, large, and the line under it. The token is named as arrived only once it did. */
export function soldWords(sale: SoldSale): { headline: string; under?: string } {
  const symbol = sale.token?.symbol ?? "the token";
  const paid = { headline: usdc(sale.usdc) };
  const { got } = sale;
  switch (got.kind) {
    case "token":
      return { headline: exactToken(got.amount, got.decimals, symbol), under: `From ${paid.headline}` };
    case "worth": {
      const worth = worthLine(got.about, symbol);
      return worth ? { ...paid, under: worth } : paid;
    }
    case "usdc":
      return paid;
    case "usdc-left":
      return { ...paid, under: `You kept the USDC. No swap into ${symbol} was made.` };
    case "swap-offered":
      return { ...paid, under: `The swap into ${symbol} waits for you.` };
    case "swapping":
      return { ...paid, under: `On its way into ${symbol}.` };
  }
}
