import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountMenu } from "../src/components/AccountMenu";
import { HeaderLinks, TabBar } from "../src/components/Navigation";
import { SiteChrome } from "../src/components/SiteChrome";
import { SiteHeader } from "../src/components/SiteHeader";

const state = vi.hoisted(() => ({
  path: "/",
  wallet: undefined as { address: string } | undefined,
  restoring: false,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => state.path,
}));
vi.mock("../src/components/SiteFooter", () => ({ SiteFooter: () => <footer>site footer</footer> }));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: state.wallet,
    restoring: state.restoring,
    openConnect: () => undefined,
    openAccount: () => undefined,
    chooseWallet: () => undefined,
  }),
}));

const ADDRESS = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

const links = (html: string) =>
  [...html.matchAll(/<a\b([^>]*)>(.*?)<\/a>/g)].map((m) => ({
    label: (m[2] ?? "").replace(/<[^>]+>/g, ""),
    href: /href="([^"]*)"/.exec(m[1] ?? "")?.[1],
    current: /aria-current="([^"]*)"/.exec(m[1] ?? "")?.[1],
    icon: /<svg[^>]*aria-hidden="true"/.test(m[2] ?? ""),
  }));

beforeEach(() => {
  state.path = "/";
  state.wallet = undefined;
  state.restoring = false;
});

describe("the phone's tab bar", () => {
  it("is a navigation of Home, Tokens, Your Cards and Your communities, each an icon with a label", () => {
    const html = renderToStaticMarkup(<TabBar />);
    expect(html).toMatch(/^<nav class="tabbar" aria-label="Main">/);
    expect(links(html)).toEqual([
      { label: "Home", href: "/", current: "page", icon: true },
      { label: "Tokens", href: "/tokens", current: undefined, icon: true },
      { label: "Your Cards", href: "/cards", current: undefined, icon: true },
      { label: "Communities", href: "/token-pack/pages", current: undefined, icon: true },
    ]);
  });

  it("draws a house for Home, two coins for Tokens, a slab for Your Cards and a storefront for Communities", () => {
    const html = renderToStaticMarkup(<TabBar />);
    expect([...html.matchAll(/data-icon="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "house",
      "coins",
      "slab",
      "store",
    ]);
  });

  it("marks Home on the home screen, and Tokens on a token's page, where Tokens leads back to the list", () => {
    const current = () => links(renderToStaticMarkup(<TabBar />)).map((l) => l.current);
    expect(current()).toEqual(["page", undefined, undefined, undefined]);
    const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    state.path = `/tokens/${bonk}`;
    for (const nav of [<TabBar key="bar" />, <HeaderLinks key="header" />])
      expect(links(renderToStaticMarkup(nav)).map((l) => [l.href, l.current])).toEqual([
        ["/", undefined],
        ["/tokens", "true"],
        ["/cards", undefined],
        ["/token-pack/pages", undefined],
      ]);
  });

  it("marks the tab of the screen the Player is on, a screen under a tab included", () => {
    state.path = "/terms";
    expect(links(renderToStaticMarkup(<TabBar />)).map((l) => l.current)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    state.path = "/tokens?page=2";
    expect(links(renderToStaticMarkup(<TabBar />)).map((l) => l.current)).toEqual([
      undefined,
      "page",
      undefined,
      undefined,
    ]);
    state.path = "/cards/abc";
    expect(links(renderToStaticMarkup(<TabBar />)).map((l) => l.current)).toEqual([
      undefined,
      undefined,
      "true",
      undefined,
    ]);
    state.path = "/token-pack/preview";
    expect(links(renderToStaticMarkup(<TabBar />)).map((l) => l.current)).toEqual([
      undefined,
      undefined,
      undefined,
      "true",
    ]);
  });

  it("the header's links and the bar's tabs are the same destinations, with or without a wallet; four share the bar, so Your communities is Communities there", () => {
    for (const wallet of [undefined, { address: ADDRESS }]) {
      state.wallet = wallet;
      state.path = "/token-pack/pages";
      const expected = (communities: string) => [
        ["Home", "/", undefined],
        ["Tokens", "/tokens", undefined],
        ["Your Cards", "/cards", undefined],
        [communities, "/token-pack/pages", "page"],
      ];
      const drawn = (nav: React.ReactElement) =>
        links(renderToStaticMarkup(nav)).map((l) => [l.label, l.href, l.current]);
      expect(drawn(<HeaderLinks />)).toEqual(expected("Your communities"));
      expect(drawn(<TabBar />)).toEqual(expected("Communities"));
    }
  });

  it("works the same with no wallet connected", () => {
    state.path = "/cards";
    expect(links(renderToStaticMarkup(<TabBar />)).map((l) => l.href)).toEqual([
      "/",
      "/tokens",
      "/cards",
      "/token-pack/pages",
    ]);
  });

  it("is put away by its look as well as its reach", () => {
    expect(css).toMatch(/\.tabbar\[inert\] \{\s*visibility: hidden;/);
  });

  it("each full-screen flow says it is up from the component that takes the window", () => {
    const src = (file: string) => readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
    expect(src("rip3d/Rip3D.tsx")).toMatch(/export function Rip3D\([^)]*\) \{\s*useFullScreenFlow\("rip"\);/);
    expect(src("GuideDialog.tsx")).toMatch(/function StoryDialog\([\s\S]*?useFullScreenFlow\("guide"\);/);
    expect(src("CardWait.tsx")).toMatch(/export function CardWait\([\s\S]*?useFullScreenFlow\("approval"\);/);
  });

  it("is on every screen but another app's checkout window: the layout draws it once, beside the pages", () => {
    const layout = readFileSync(new URL("../src/app/layout.tsx", import.meta.url), "utf8");
    expect(layout.match(/<SiteChrome \/>/g)).toHaveLength(1);
    expect(layout).not.toMatch(/<TabBar \/>/);
    state.path = "/cards";
    expect(renderToStaticMarkup(<SiteChrome />)).toMatch(/site footer.*class="tabbar/);
    state.path = "/checkout";
    expect(renderToStaticMarkup(<SiteChrome />)).toBe("");
  });
});

describe("the bar and the page on a phone", () => {
  it("the bar stands above the phone's gesture area", () => {
    expect(css).toMatch(/\.tabbar \{[^}]*padding-bottom: env\(safe-area-inset-bottom, 0px\);/);
  });

  it("the page ends above the bar, a pinned bar stands on it, and the toasts sit below the header and the notch", () => {
    expect(css).toMatch(/--floor: calc\(var\(--tab-h\) \+ env\(safe-area-inset-bottom, 0px\)\);/);
    expect(css).toMatch(/\nbody \{\s*padding-bottom: var\(--floor\);/);
    for (const bar of ["rip-bar", "action-bar", "ticket-bar"])
      expect(css, bar).toMatch(
        new RegExp(`\\.${bar} \\{[^}]*padding: [^;]*calc\\(14px \\+ var\\(--floor\\)\\);`),
      );
    // `--toasts-under` is where the header ends on screen, 0 once it has scrolled away (components/Toasts.tsx).
    expect(css).toMatch(
      /\.toasts \{[^}]*inset: calc\(max\(env\(safe-area-inset-top, 0px\), var\(--toasts-under, 0px\)\) \+ 8px\) 12px auto;/,
    );
  });

  it("only a phone has the bar: a wide screen has the header's links instead", () => {
    expect(css).toMatch(
      /@media \(min-width: 900px\) \{\s*:root \{\s*--tab-h: 0px;\s*\}\s*\.tabbar \{\s*display: none;/,
    );
    expect(css).toMatch(/@media \(max-width: 899px\) \{\s*\.site-header \.header-nav \{\s*display: none;/);
  });

  it("the bar keeps still through a page change, as the header does", () => {
    expect(css).toMatch(/\.tabbar \{[^}]*view-transition-name: tabbar;/);
    expect(css).toMatch(
      /::view-transition-group\(tabbar\),\s*::view-transition-new\(tabbar\) \{\s*animation: none;/,
    );
    expect(css).toMatch(/::view-transition-old\(tabbar\) \{\s*display: none;/);
  });
});

describe("the wide screen's header links", () => {
  it("are the same four destinations, with or without a wallet, and the current one marked", () => {
    state.path = "/terms";
    const html = renderToStaticMarkup(<HeaderLinks />);
    expect(html).toMatch(/^<nav class="links header-nav" aria-label="Main">/);
    expect(links(html).map((l) => [l.label, l.href, l.current])).toEqual([
      ["Home", "/", undefined],
      ["Tokens", "/tokens", undefined],
      ["Your Cards", "/cards", undefined],
      ["Your communities", "/token-pack/pages", undefined],
    ]);
  });

  it("stand in the header before the wallet button, which stays last", () => {
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html.indexOf("header-nav")).toBeGreaterThan(html.indexOf("wordmark"));
    expect(html.indexOf("Connect wallet")).toBeGreaterThan(html.indexOf("Your Cards"));
    state.wallet = { address: ADDRESS };
    const withWallet = renderToStaticMarkup(<SiteHeader />);
    expect(withWallet.indexOf('aria-haspopup="menu"')).toBeGreaterThan(withWallet.indexOf("Your Cards"));
  });

  it("are real links from the first paint, while the wallet button is still held", () => {
    state.restoring = true;
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(links(html).map((l) => l.label)).toEqual([
      "Kasor",
      "Home",
      "Tokens",
      "Your Cards",
      "Your communities",
    ]);
    expect(html).toContain('<span class="btn secondary chip header-hold" aria-hidden="true"></span>');
  });
});

describe("the account menu", () => {
  it("offers Your Cards, with no Predictions or positions entry", () => {
    const html = renderToStaticMarkup(<AccountMenu address={ADDRESS} defaultOpen />);
    expect(links(html).map((link) => link.href)).toEqual(["/cards", "/token-pack/pages"]);
  });
});
it("shows Your communities in the wallet menu, the header and the tab bar", () => {
  state.path = "/token-pack/pages";
  state.wallet = { address: ADDRESS };
  expect(links(renderToStaticMarkup(<HeaderLinks />))).toHaveLength(4);
  expect(links(renderToStaticMarkup(<HeaderLinks />)).at(-1)).toMatchObject({
    label: "Your communities",
    href: state.path,
    current: "page",
  });
  expect(renderToStaticMarkup(<AccountMenu address={ADDRESS} defaultOpen />)).toContain("Your communities");
  expect(renderToStaticMarkup(<TabBar />)).toContain("Communities");
});
it("keeps the entry footer before connection and gates Your communities", () => {
  for (state.path of ["/token-pack/preview", "/dev/screens/creator-no-wallet", "/token-pack/pages"]) {
    state.wallet = undefined;
    if (state.path === "/token-pack/pages") expect(renderToStaticMarkup(<SiteChrome />)).toBe("");
    else expect(renderToStaticMarkup(<SiteChrome />)).toContain("site footer");
    state.wallet = { address: ADDRESS };
    expect(renderToStaticMarkup(<SiteChrome />)).toContain("site footer");
  }
});
