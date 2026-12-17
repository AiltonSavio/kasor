import { describe, expect, it } from "vitest";
import { fixtureNetwork, fixtureStandsFor } from "../src/app/dev/devScreens";
import {
  createNavState,
  DESTINATIONS,
  FULL_SCREEN_FLOWS,
  navItems,
  showsDevnetFunds,
  showsSiteChrome,
  tabOf,
  tapOn,
} from "../src/lib/navigation";
import {
  CARDS,
  CHECKOUT,
  CHECKOUT_DEMO,
  cardPath,
  DEVELOPERS_CHECKOUT,
  HOME,
  packPath,
  splitPackPath,
  splitPath,
  TERMS,
} from "../src/lib/routes";
import { mintPath } from "../src/lib/tokenPack/mintPath";

const TOKEN_PAGE = mintPath("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");

describe("the destinations", () => {
  it("are Packs, Tokens, Your Cards and Your communities, in that order, each with its own screen", () => {
    expect(DESTINATIONS.map((d) => [d.label, d.href])).toEqual([
      ["Packs", HOME],
      ["Tokens", "/tokens"],
      ["Your Cards", CARDS],
      ["Your communities", "/token-pack/pages"],
    ]);
    expect(DESTINATIONS.filter((d) => d.needsWallet).map((d) => d.tab)).toEqual(["communities"]);
  });

  it("Tokens, Your Cards and Your communities open in their own tab; Packs opens the home screen, which is in none", () => {
    for (const d of DESTINATIONS) expect(tabOf(d.href), d.label).toBe(d.tab === "packs" ? undefined : d.tab);
  });
});

describe("every route maps to its tab or to no tab", () => {
  it("the home screen is in no tab: it finds a token and shows no Packs", () => {
    for (const path of [HOME, "/?c=onepiece", "/#top"]) expect(tabOf(path), path).toBeUndefined();
  });

  it("Tokens holds Kasor's list of tokens, on any of its pages", () => {
    for (const path of ["/tokens", "/tokens?page=2&sort=volume"]) expect(tabOf(path), path).toBe("tokens");
  });

  it("Packs holds a token's page, splitting a pack and a Pack Split; an old pack address leads home, in no tab", () => {
    expect(tabOf(packPath("pokemon_50"))).toBeUndefined();
    for (const path of [
      TOKEN_PAGE,
      `${TOKEN_PAGE}?pack=onepiece_50#odds`,
      splitPackPath("pokemon_50"),
      splitPath("abc"),
    ])
      expect(tabOf(path), path).toBe("packs");
  });

  it("Your Cards holds the list, a Card, its trade", () => {
    for (const path of [CARDS, cardPath("abc"), "/cards/abc/trade?side=short"])
      expect(tabOf(path), path).toBe("cards");
  });

  it("another app's checkout window is in no tab and shows none of the site around it", () => {
    for (const path of [CHECKOUT, `${CHECKOUT}?session=abc&mode=popup`]) {
      expect(tabOf(path), path).toBeUndefined();
      expect(showsSiteChrome(path), path).toBe(false);
      expect(showsDevnetFunds(path), path).toBe(false);
    }
    expect(showsSiteChrome(HOME)).toBe(true);
    expect(showsSiteChrome(TERMS)).toBe(true);
  });

  it("the developer page is Kasor's, in no tab; its demo app stands for another app and shows none of the site", () => {
    expect(tabOf(DEVELOPERS_CHECKOUT)).toBeUndefined();
    expect(showsSiteChrome(DEVELOPERS_CHECKOUT)).toBe(true);
    expect(tabOf(CHECKOUT_DEMO)).toBeUndefined();
    expect(showsSiteChrome(`${CHECKOUT_DEMO}?kasor_status=sold`)).toBe(false);
  });

  it("the terms and an address the app does not know are in no tab", () => {
    expect(tabOf(TERMS)).toBeUndefined();
    expect(tabOf("/nowhere")).toBeUndefined();
    expect(tabOf("/dev/screens/owned")).toBeUndefined();
  });
});

describe("the current tab is marked", () => {
  const marks = (path: string) => navItems(path).map((i) => i.current);

  it("as the page on the tab's own screen, and as the section on a screen under it", () => {
    expect(marks(HOME)).toEqual([undefined, undefined, undefined, undefined]);
    expect(marks(TOKEN_PAGE)).toEqual(["page", undefined, undefined, undefined]);
    expect(navItems("/tokens/abc?pack=x")[0]?.href).toBe("/tokens/abc");
    expect(marks("/tokens")).toEqual([undefined, "page", undefined, undefined]);
    expect(marks("/tokens?page=2")).toEqual([undefined, "page", undefined, undefined]);
    expect(marks(CARDS)).toEqual([undefined, undefined, "page", undefined]);
    expect(marks(cardPath("abc"))).toEqual([undefined, undefined, "true", undefined]);
    expect(marks(packPath("pokemon_50"))).toEqual([undefined, undefined, undefined, undefined]);
    expect(marks("/token-pack/pages")).toEqual([undefined, undefined, undefined, "page"]);
    expect(marks("/token-pack/preview?mint=abc")).toEqual([undefined, undefined, undefined, "true"]);
    expect(marks("/tokens/abc")).toEqual(["page", undefined, undefined, undefined]);
  });

  it("no tab is marked outside the four", () => {
    expect(marks(TERMS)).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("a tap on a tab", () => {
  const tap = (path: string, tab: string) => {
    const item = navItems(path).find((i) => i.tab === tab);
    if (!item) throw new Error(`no ${tab}`);
    return tapOn(item);
  };

  it("scrolls the tab's own screen to the top when the Player is already on it", () => {
    expect(tap(CARDS, "cards")).toBe("top");
    expect(tap(`${TOKEN_PAGE}?pack=onepiece_50`, "packs")).toBe("top");
  });

  it("opens the tab's screen from anywhere else, a screen under the same tab included", () => {
    expect(tap(cardPath("abc"), "cards")).toBe("go");
    expect(tap(CARDS, "packs")).toBe("go");
  });
});

describe("full-screen flows hide the bar", () => {
  it("the rip, How it works and a wallet approval are the flows", () => {
    expect([...FULL_SCREEN_FLOWS].sort()).toEqual(["approval", "guide", "rip"]);
  });

  it("every one of them hides it while it is up, and it comes back when the flow ends", () => {
    for (const flow of FULL_SCREEN_FLOWS) {
      const nav = createNavState();
      expect(nav.barHidden()).toBe(false);
      const leave = nav.enter(flow);
      expect(nav.barHidden(), flow).toBe(true);
      leave();
      expect(nav.barHidden(), flow).toBe(false);
    }
  });

  it("stays hidden until the last flow ends (the rip asks for the wallet inside itself)", () => {
    const nav = createNavState();
    const endRip = nav.enter("rip");
    const endApproval = nav.enter("approval");
    endRip();
    expect(nav.barHidden()).toBe(true);
    endRip();
    expect(nav.barHidden()).toBe(true);
    endApproval();
    expect(nav.barHidden()).toBe(false);
  });

  it("tells whoever draws the bar when that changes, and only then", () => {
    const nav = createNavState();
    let calls = 0;
    const stop = nav.subscribe(() => calls++);
    const leave = nav.enter("guide");
    expect(calls).toBe(1);
    leave();
    leave();
    expect(calls).toBe(2);
    stop();
    nav.enter("rip");
    expect(calls).toBe(2);
  });
});

describe("a fixture screen stands in for a real one", () => {
  it("so the bar marks the tab of the screen it shows, until the fixture is left", () => {
    const nav = createNavState();
    expect(nav.standIn()).toBeUndefined();
    const leave = nav.standFor(cardPath("abc"));
    expect(nav.standIn()).toBe(cardPath("abc"));
    leave();
    expect(nav.standIn()).toBeUndefined();
  });

  it("each fixture shows its screen's tab: a pack, the list, a Card", () => {
    const tab = (path: string) => {
      const real = fixtureStandsFor(path);
      return real === undefined ? undefined : tabOf(real);
    };
    expect(tab("/dev/token-page/logo-orange")).toBe("packs");
    expect(tab("/dev/screens/yours")).toBe("cards");
    expect(tab("/dev/screens/owned")).toBe("cards");
    expect(tab("/dev/forfeit/live")).toBe("cards");
    expect(tab("/dev/screens/yours-no-wallet")).toBe("cards");
    expect(tab("/dev/screens/split-choose")).toBe("packs");
    expect(tab("/dev/screens/split-filling")).toBe("packs");
    expect(tab("/dev/screens/split-won")).toBe("packs");
    expect(fixtureStandsFor("/dev/creator-entry/found")).toBe("/token-pack/preview");
    expect(tab("/dev/creator-entry/found")).toBe("communities");
  });

  it("a token's page fixtures stand for a token's page, so Packs is marked on them, on the site's network", () => {
    for (const path of ["/dev/token-page/logo-orange", "/dev/screens/packs-share"])
      expect(tabOf(fixtureStandsFor(path) ?? ""), path).toBe("packs");
    expect(fixtureNetwork("/dev/token-page/logo-orange")).toBeUndefined();
    expect(fixtureNetwork("/cards")).toBeUndefined();
    const nav = createNavState();
    const leave = nav.standFor(HOME, "mainnet");
    expect(nav.standInNetwork()).toBe("mainnet");
    leave();
    expect(nav.standInNetwork()).toBeUndefined();
  });

  it("a gallery, a full-screen flow and a real address stand for nothing", () => {
    for (const path of [
      "/dev/screens/pouches",
      "/dev/token-seal",
      "/dev/guide/1",
      "/dev/rip3d",
      "/cards",
      "/",
    ])
      expect(fixtureStandsFor(path), path).toBeUndefined();
  });
});
it("Your communities is always a destination, and its screens light it", async () => {
  const { parseRoute } = await import("../src/lib/routes");
  expect(parseRoute("/token-pack/pages").name).toBe("creator-pages");
  expect(parseRoute("/token-pack/preview").name).toBe("creator-studio");
  expect(fixtureStandsFor("/dev/screens/your-pages")).toBe("/token-pack/pages");
  expect(tabOf("/token-pack/pages")).toBe("communities");
  expect(tabOf("/token-pack/preview")).toBe("communities");
});

describe("a tap on Your communities", () => {
  const tokens = (path: string) => {
    const item = navItems(path).find((i) => i.tab === "communities");
    if (!item) throw new Error("no Your communities");
    return item;
  };

  it("asks for a wallet first when none is connected, from any screen, and never for the other tabs", () => {
    expect(tapOn(tokens(HOME), { connected: false })).toBe("connect");
    expect(tapOn(tokens("/token-pack/pages"), { connected: false })).toBe("connect");
    for (const item of navItems(CARDS).filter((i) => i.tab !== "communities"))
      expect(tapOn(item, { connected: false })).not.toBe("connect");
  });

  it("opens the screen for a connected wallet, and scrolls it to the top when she is on it", () => {
    expect(tapOn(tokens(HOME), { connected: true })).toBe("go");
    expect(tapOn(tokens("/token-pack/preview"), { connected: true })).toBe("go");
    expect(tapOn(tokens("/token-pack/pages"), { connected: true })).toBe("top");
  });

  it("goes on after the wallet connects: once, for that destination, and only while she is still on the screen she tapped on", () => {
    const nav = createNavState();
    expect(nav.takeWanted("/token-pack/pages", HOME)).toBe(false);
    nav.wantAfterConnect("/token-pack/pages", HOME);
    expect(nav.takeWanted(CARDS, HOME)).toBe(false);
    expect(nav.takeWanted("/token-pack/pages", HOME)).toBe(true);
    expect(nav.takeWanted("/token-pack/pages", HOME)).toBe(false);
    nav.wantAfterConnect("/token-pack/pages", HOME);
    expect(nav.takeWanted("/token-pack/pages", CARDS)).toBe(false);
    expect(nav.takeWanted("/token-pack/pages", HOME)).toBe(false);
  });
});
