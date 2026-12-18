import type { FixtureAnswer } from "@/app/dev/fixtureFetch";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { type HeldToken, type HeldTokens, NO_PRICE_REASON } from "@/lib/tokenPack/held";

export const FIXTURE_HOLDER = "9xAna222222222222222222222222222222222222222";
export const FIXTURE_PUBLISHED = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

const held = (
  mint: string,
  name: string,
  symbol: string,
  image: string | undefined,
  valueUsd?: number,
): HeldToken => ({
  chain: "Solana",
  mint,
  name,
  symbol,
  ...(image ? { image } : {}),
  liquidityUsd: 0,
  listed: valueUsd !== undefined,
  ...(valueUsd === undefined
    ? { supported: false, reason: NO_PRICE_REASON }
    : {
        supported: true,
        valueUsd,
        value: valueUsd.toLocaleString("en-US", { style: "currency", currency: "USD" }),
      }),
});
// Ana holds four tokens: Bonk's page is published, so it leads though she holds more dogwifhat; MoonCat has no price.
const HELD: HeldToken[] = [
  held(
    "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    "dogwifhat",
    "$WIF",
    "/dev/token-logos/square.png",
    1240.15,
  ),
  held(FIXTURE_PUBLISHED, "Bonk", "BONK", "/dev/token-logos/round.png", 412.6),
  held("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "Jupiter", "JUP", undefined, 86.2),
  held("6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8", "MoonCat", "MCAT", undefined),
];

/** What the server answers a My tokens fixture's wallet read: its tokens, a refusal, or nothing yet. */
export function myTokensAnswer(screen: string): FixtureAnswer {
  if (screen === "my-tokens-failed") return { json: { error: "down" }, status: 502 };
  const listed = screen === "my-tokens";
  const json: HeldTokens = {
    wallet: FIXTURE_HOLDER,
    tokens: listed ? HELD : [],
    notRead: listed ? 7 : 0,
    attribution: ATTRIBUTION,
  };
  return { json };
}
