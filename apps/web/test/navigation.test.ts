import { describe, expect, it } from "vitest";
import { fixtureNetwork, fixtureStandsFor } from "../src/lib/devScreens";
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
  betPath,
  CARDS,
  CHECKOUT,
  CHECKOUT_DEMO,
  cardPath,
  DEVELOPERS_CHECKOUT,
  HOME,
  marketPath,
  PREDICTIONS,
  packPath,
  splitPackPath,
  splitPath,
  TERMS,
} from "../src/lib/routes";

describe("the destinations", () => {
  it("are Packs and Your Cards, in that order, each with its own screen", () => {
    expect(DESTINATIONS.map((d) => [d.label, d.href])).toEqual([
      ["Packs", HOME],
      ["Your Cards", CARDS],
    ]);
  });

  it("each open in their own tab", () => {
    for (const d of DESTINATIONS) expect(tabOf(d.href)).toBe(d.tab);
  });
});

describe("every route maps to its tab or to no tab", () => {
  it("Packs holds the main page, a pack, splitting it and a Pack Split", () => {
    for (const path of [
      HOME,
      "/?c=onepiece",
      packPath("pokemon_50"),
      splitPackPath("pokemon_50"),
      splitPath("abc"),
    ])
      expect(tabOf(path), path).toBe("packs");
  });

  it("legacy bookmarks leave both tabs unselected", () => {
    expect(tabOf(PREDICTIONS)).toBeUndefined();
    expect(tabOf("/predictions/positions")).toBeUndefined();
    expect(tabOf("/predictions/")).toBeUndefined();
    expect(tabOf(marketPath("63o6Jd6w2jLgHk97hx2Ly5F8WxpKVt1WfAEEXqv5W3Yp"))).toBeUndefined();
  });

  it("Your Cards holds the list, a Card, its trade and its bet", () => {
    for (const path of [
      CARDS,
      cardPath("abc"),
      "/cards/abc/trade?side=short",
      betPath({ card: "abc", loanNumber: 3n }),
    ])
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
    expect(marks(HOME)).toEqual(["page", undefined]);
    expect(marks(PREDICTIONS)).toEqual([undefined, undefined]);
    expect(marks(CARDS)).toEqual([undefined, "page"]);
    expect(marks(cardPath("abc"))).toEqual([undefined, "true"]);
    expect(marks(packPath("pokemon_50"))).toEqual(["true", undefined]);
  });

  it("no tab is marked outside the two", () => {
    expect(marks(TERMS)).toEqual([undefined, undefined]);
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
    expect(tap("/?c=onepiece", "packs")).toBe("top");
  });

  it("opens the tab's screen from anywhere else, a screen under the same tab included", () => {
    expect(tap(cardPath("abc"), "cards")).toBe("go");
    expect(tap(CARDS, "packs")).toBe("go");
    expect(tap(PREDICTIONS, "cards")).toBe("go");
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

  it("each fixture shows its screen's tab: a pack, the markets, the list, a Card or its bet", () => {
    const tab = (path: string) => {
      const real = fixtureStandsFor(path);
      return real === undefined ? undefined : tabOf(real);
    };
    expect(tab("/dev/screens/pack-page-offer")).toBe("packs");
    expect(tab("/dev/screens/market-sheet")).toBeUndefined();
    expect(tab("/dev/screens/yours")).toBe("cards");
    expect(tab("/dev/screens/owned")).toBe("cards");
    expect(tab("/dev/forfeit/live")).toBe("cards");
    expect(tab("/dev/predict/open")).toBe("cards");
    expect(tab("/dev/screens/direct-bets-no-wallet")).toBeUndefined();
    expect(tab("/dev/screens/yours-no-wallet")).toBe("cards");
    expect(tab("/dev/screens/split-choose")).toBe("packs");
    expect(tab("/dev/screens/split-filling")).toBe("packs");
    expect(tab("/dev/screens/split-won")).toBe("packs");
    expect(tab("/dev/screens/pack-or-pump-down")).toBe("packs");
    expect(fixtureStandsFor("/dev/creator-entry/found")).toBe("/token-pack/preview");
    expect(tab("/dev/creator-entry/found")).toBeUndefined();
  });

  it("the first screen's fixtures stand for it, and one shows it as on mainnet, so the footer is drawn for that network", () => {
    for (const name of ["home", "home-markets-loading", "home-markets-none", "home-mainnet"])
      expect(fixtureStandsFor(`/dev/screens/${name}`), name).toBe(HOME);
    expect(fixtureNetwork("/dev/screens/home-mainnet")).toBe("mainnet");
    expect(fixtureNetwork("/dev/screens/home")).toBeUndefined();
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
it("recognises Your tokens without adding a phone tab", async () => {
  const { parseRoute } = await import("../src/lib/routes");
  expect(parseRoute("/token-pack/pages").name).toBe("creator-pages");
  expect(fixtureStandsFor("/dev/screens/your-pages")).toBe("/token-pack/pages");
  expect(navItems("/token-pack/pages").map((i) => i.current)).toEqual([undefined, undefined]);
});
