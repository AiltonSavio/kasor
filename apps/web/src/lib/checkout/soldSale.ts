import type { SellFor, TokenUnits } from "./sellFor";
import type { JourneyScreen } from "./tokenJourney";

/**
 * What she got from a Card sold through its checkout: the sale's USDC always arrives first. "token": the swap delivered
 * the token. "worth": devnet sold for USDC after Sell for the token, so the token is only what the USDC is worth, never
 * what arrived. "usdc-left": she asked for the token and the swap did not run, so the USDC stays.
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
  const sold = { usdc: journey.sale, saleSignature: journey.saleSignature };
  const got = ((): SoldGot => {
    switch (journey.kind) {
      case "swapping":
        return { kind: "swapping" };
      case "swap":
        if (!journey.usdcKept) return { kind: "swap-offered" };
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
