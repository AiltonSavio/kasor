import { describe, expect, it } from "vitest";
import { tabOf } from "../src/lib/navigation";
import { cardPath, mintPath, packPath, parseRoute, splitPackPath, TOKENS } from "../src/lib/routes";

describe("the app's addresses", () => {
  it("name every screen", () => {
    expect(parseRoute("/")).toEqual({ name: "home" });
    expect(parseRoute("/?c=onepiece")).toEqual({ name: "home" });
    const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    expect(parseRoute(`${mintPath(bonk, "onepiece_50")}#odds`)).toEqual({ name: "token-page", mint: bonk });
    expect(parseRoute("/packs/onepiece_50")).toEqual({ name: "home" });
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

  it("gives a token's Packs a screen named by its full mint, under the Tokens tab, so a copied link opens the same token", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    expect(mintPath(mint)).toBe(`/tokens/${mint}`);
    expect(parseRoute(`${mintPath(mint)}?q=x`)).toEqual({ name: "token-page", mint });
    expect(parseRoute(`/?token=${mint}&pack=abc`)).toEqual({ name: "token-page", mint });
    expect(parseRoute(TOKENS)).toEqual({ name: "tokens" });
    expect(tabOf(mintPath(mint))).toBe("tokens");
    expect(tabOf(TOKENS)).toBe("tokens");
  });

  it("still reads the old checkout page's address, which sends an old link on to the token page", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const old = `/tokens/${mint}/buy/onepiece_25`;
    expect(parseRoute(`${old}?session=abc`)).toEqual({ name: "token-buy", mint, code: "onepiece_25" });
    expect(tabOf(old)).toBe("tokens");
  });

  it("maps shared Pack links to home and Card links to the Card", () => {
    expect(parseRoute(packPath("eipokemon_250"))).toEqual({ name: "home" });
    expect(parseRoute(cardPath("abc"))).toEqual({ name: "card", card: "abc" });
  });

  it("ignores a trailing slash, a query and a hash, so a pasted link opens the same screen", () => {
    expect(parseRoute("/cards/")).toEqual({ name: "cards" });
    expect(parseRoute("/packs/onepiece_50?x=1#top")).toEqual({ name: "home" });
  });

  it("does not know the old risks and loan addresses or a path that is too deep", () => {
    expect(parseRoute("/risks")).toEqual({ name: "unknown" });
    expect(parseRoute("/cards/a/b")).toEqual({ name: "unknown" });
    expect(parseRoute("/packs")).toEqual({ name: "unknown" });
  });
});
