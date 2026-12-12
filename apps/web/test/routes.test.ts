import { describe, expect, it } from "vitest";
import { tabOf } from "../src/lib/navigation";
import {
  cardPath,
  marketPath,
  POSITIONS,
  packOrPumpPath,
  packPath,
  parseRoute,
  splitPackPath,
  TOKENS,
  tokenBuyPath,
  tokenPath,
} from "../src/lib/routes";

describe("the app's addresses", () => {
  it("name every screen", () => {
    expect(parseRoute("/")).toEqual({ name: "home" });
    expect(parseRoute("/packs/onepiece_50")).toEqual({ name: "pack", code: "onepiece_50" });
    expect(parseRoute("/cards")).toEqual({ name: "cards" });
    expect(parseRoute("/cards/9QDAc9bM9n2BuPgTakaE9yTXQZ1Tmkicnfck2MsxUEWu")).toEqual({
      name: "card",
      card: "9QDAc9bM9n2BuPgTakaE9yTXQZ1Tmkicnfck2MsxUEWu",
    });
    expect(parseRoute("/cards/abc/trade?side=short")).toEqual({ name: "ticket", card: "abc" });
    expect(parseRoute("/terms")).toEqual({ name: "terms" });
  });

  it("opens a pack's split screen from Split beside Rip (ticket 77)", () => {
    expect(splitPackPath("pokemon_25")).toBe("/packs/pokemon_25/split");
    expect(parseRoute(splitPackPath("pokemon_25"))).toEqual({ name: "split-pack", code: "pokemon_25" });
    expect(parseRoute("/packs/pokemon_25/split/more")).toEqual({ name: "unknown" });
  });

  it("opens Pack or Pump from a pack's screen, under the Packs tab", () => {
    expect(packOrPumpPath("pokemon_25")).toBe("/packs/pokemon_25/pack-or-pump");
    expect(parseRoute(packOrPumpPath("pokemon_25"))).toEqual({ name: "pack-or-pump", code: "pokemon_25" });
    expect(tabOf(packOrPumpPath("pokemon_25"))).toBe("packs");
    expect(packOrPumpPath("pokemon_25", "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump")).toBe(
      "/packs/pokemon_25/pack-or-pump?coin=NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
    );
  });

  it("gives a token's Packs a screen named by its full mint, under the Packs tab, so a copied link opens the same token", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    expect(tokenPath(mint)).toBe(`/tokens/${mint}`);
    expect(parseRoute(`${tokenPath(mint)}?q=x`)).toEqual({ name: "token", mint });
    expect(parseRoute(TOKENS)).toEqual({ name: "tokens" });
    expect(tabOf(tokenPath(mint))).toBe("packs");
    expect(tabOf(TOKENS)).toBe("packs");
  });

  it("gives buying one Pack for a token its own screen, so a reload in the middle of a checkout lands back on it", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const buy = tokenBuyPath(mint, "onepiece_25");
    expect(buy).toBe(`/tokens/${mint}/buy/onepiece_25`);
    expect(parseRoute(`${buy}?session=abc`)).toEqual({ name: "token-buy", mint, code: "onepiece_25" });
    expect(tabOf(buy)).toBe("packs");
  });

  it("gives each market its own screen under Predictions, so a reload or a shared link opens it (ticket 99)", () => {
    const market = "63o6Jd6w2jLgHk97hx2Ly5F8WxpKVt1WfAEEXqv5W3Yp";
    expect(marketPath(market)).toBe(`/predictions/${market}`);
    expect(parseRoute(marketPath(market))).toEqual({ name: "market", market });
    expect(parseRoute(`/predictions/${market}/?side=no`)).toEqual({ name: "market", market });
    expect(parseRoute(`/predictions/${market}/more`)).toEqual({ name: "unknown" });
  });

  it("gives the Player's positions their own screen under Predictions, never read as a market", () => {
    expect(POSITIONS).toBe("/predictions/positions");
    expect(parseRoute(POSITIONS)).toEqual({ name: "positions" });
    expect(parseRoute(`${POSITIONS}/`)).toEqual({ name: "positions" });
    expect(tabOf(POSITIONS)).toBe("predictions");
  });

  it("round-trips a path built from a pack code or a Card address", () => {
    expect(parseRoute(packPath("eipokemon_250"))).toEqual({ name: "pack", code: "eipokemon_250" });
    expect(parseRoute(cardPath("abc"))).toEqual({ name: "card", card: "abc" });
  });

  it("ignores a trailing slash, a query and a hash, so a pasted link opens the same screen", () => {
    expect(parseRoute("/cards/")).toEqual({ name: "cards" });
    expect(parseRoute("/packs/onepiece_50?x=1#top")).toEqual({ name: "pack", code: "onepiece_50" });
  });

  it("does not know the old risks and loan addresses or a path that is too deep", () => {
    expect(parseRoute("/risks")).toEqual({ name: "unknown" });
    expect(parseRoute("/cards/a/b")).toEqual({ name: "unknown" });
    expect(parseRoute("/packs")).toEqual({ name: "unknown" });
  });
});
