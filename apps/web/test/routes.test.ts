import { describe, expect, it } from "vitest";
import { cardPath, packPath, parseRoute } from "../src/lib/routes";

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
