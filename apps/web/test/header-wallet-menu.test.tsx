import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountMenu } from "../src/components/AccountMenu";
import { SiteHeader } from "../src/components/SiteHeader";
import { headerHasCards, menuFocusTarget } from "../src/lib/accountMenu";

const state = vi.hoisted(() => ({ wallet: undefined as { address: string } | undefined }));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: state.wallet,
    openConnect: () => undefined,
    openAccount: () => undefined,
    chooseWallet: () => undefined,
  }),
}));

const ADDRESS = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";

describe("the header, before a wallet connects", () => {
  beforeEach(() => {
    state.wallet = undefined;
  });
  it("has no Your Cards and offers Connect wallet", () => {
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html).not.toContain("Your Cards");
    expect(html).toContain("Connect wallet");
    expect(html).not.toContain('aria-haspopup="menu"');
  });
});

describe("the header, once a wallet is connected", () => {
  beforeEach(() => {
    state.wallet = { address: ADDRESS };
  });
  it("shows Your Cards in the navbar and a menu button instead of Connect wallet", () => {
    const html = renderToStaticMarkup(<SiteHeader />);
    expect(html).toContain('<nav class="links"');
    expect(html).toContain("Your Cards");
    expect(html).not.toContain("Connect wallet");
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="menu"');
  });
  it("opens a menu of Your Cards, Predictions, Copy address, Balance and funds and Disconnect, as menu items", () => {
    const html = renderToStaticMarkup(<AccountMenu address={ADDRESS} defaultOpen />);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('role="menu"');
    const items = [...html.matchAll(/role="menuitem"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(items).toEqual(["Your Cards", "Predictions", "Copy address", "Balance and funds", "Disconnect"]);
  });
});

describe("the menu's keys", () => {
  it("moves with the arrows, wrapping, and to the ends with Home and End", () => {
    expect(menuFocusTarget("ArrowDown", 0, 4)).toBe(1);
    expect(menuFocusTarget("ArrowDown", 3, 4)).toBe(0);
    expect(menuFocusTarget("ArrowUp", 0, 4)).toBe(3);
    expect(menuFocusTarget("Home", 2, 4)).toBe(0);
    expect(menuFocusTarget("End", 0, 4)).toBe(3);
    expect(menuFocusTarget("a", 0, 4)).toBeUndefined();
    expect(menuFocusTarget("ArrowDown", -1, 0)).toBeUndefined();
  });
  it("offers Your Cards in the header only with a wallet", () => {
    expect(headerHasCards(undefined)).toBe(false);
    expect(headerHasCards({ address: ADDRESS })).toBe(true);
  });
});
