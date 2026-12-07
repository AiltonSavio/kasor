import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountHead } from "../src/components/AccountHead";
import { accountMenuReducer, copyAddress, copyFromMenu, initialMenu } from "../src/lib/accountMenu";
import { withData } from "./helpers/dataRoot";

const ADDRESS = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const LONGEST = "WWWW…WWWW";

const head = (over: Partial<Parameters<typeof AccountHead>[0]> = {}) =>
  renderToStaticMarkup(
    withData(
      <AccountHead
        address={ADDRESS}
        devnet
        copied={false}
        blocked={false}
        onCopy={() => undefined}
        {...over}
      />,
    ),
  );

describe("the account dialog's address line", () => {
  it("shows the short address, the Devnet badge and a copy icon, and never the full address", () => {
    const html = head();
    expect(html).toContain("4swU…KWhR");
    expect(html).toContain("Devnet");
    expect(html).toContain('aria-label="Copy address"');
    expect(html).not.toContain(ADDRESS);
    expect(html.match(/class="account-head"/g)).toHaveLength(1);
  });
  it("has no Devnet badge on mainnet", () => {
    expect(head({ devnet: false })).not.toContain("Devnet");
  });
  it("says Copied after a copy, and keeps the accessible name", () => {
    const html = head({ copied: true });
    expect(html).toContain("Copied");
    expect(html).toContain("Address copied");
    expect(html).toContain('aria-label="Copy address"');
    expect(html).not.toContain(ADDRESS);
  });
  it("has a status line that is always present, outside the button, empty until a copy", () => {
    const before = head();
    expect(before).toMatch(/<span class="visually-hidden" role="status"><\/span>/);
    expect(before.indexOf('role="status"')).toBeLessThan(before.indexOf("<button"));
    expect(head({ copied: true })).toMatch(/role="status">Address copied</);
    expect(head({ copied: true }).match(/<button[\s\S]*<\/button>/)?.[0]).not.toContain('role="status"');
  });
  it("shows the full address only when the clipboard is blocked", () => {
    expect(head({ blocked: true })).toContain(ADDRESS);
    expect(head()).not.toContain(ADDRESS);
  });
  it("keeps the longest short address on one row", () => {
    expect(head({ address: `${"W".repeat(4)}${"x".repeat(36)}${"W".repeat(4)}` })).toContain(LONGEST);
  });
});

describe("copying the address", () => {
  it("writes the address and reports copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyAddress(ADDRESS, { writeText })).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
  });
  it("reports blocked when the browser refuses", async () => {
    expect(await copyAddress(ADDRESS, { writeText: () => Promise.reject(new Error("denied")) })).toBe(
      "blocked",
    );
  });
  it("reports blocked when there is no clipboard", async () => {
    expect(await copyAddress(ADDRESS, undefined)).toBe("blocked");
  });
});

describe("the copy state", () => {
  it("shows Copied, then fades back, and a later block shows the address", () => {
    let s = accountMenuReducer(initialMenu, { type: "open" });
    s = accountMenuReducer(s, { type: "copied" });
    expect(s).toMatchObject({ copied: true, blocked: false });
    s = accountMenuReducer(s, { type: "copy-fade" });
    expect(s.copied).toBe(false);
    s = accountMenuReducer(s, { type: "blocked" });
    expect(s).toMatchObject({ copied: false, blocked: true });
  });
  it("forgets a block when the dialog opens again", () => {
    const s = accountMenuReducer({ open: false, copied: false, blocked: true }, { type: "open" });
    expect(s.blocked).toBe(false);
  });
});

const mocks = vi.hoisted(() => ({
  wallet: { address: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR", name: "Demo wallet" },
  path: "/",
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path }));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: mocks.wallet,
    chooseWallet: () => undefined,
    accountOpen: true,
    closeAccount: () => undefined,
  }),
}));
vi.mock("../src/components/useFunds", () => ({
  MAINNET: false,
  useFunds: () => ({
    busy: false,
    error: undefined,
    starter: () => undefined,
    faucet: () => undefined,
    fundingAction: "faucet",
    faucetAmount: 100,
  }),
}));
vi.mock("../src/components/Dialog", () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

describe("the account dialog", () => {
  it("holds the address line, the balance, the devnet USDC button and Disconnect, in that order, and nothing else", async () => {
    const { AccountDialog } = await import("../src/components/AccountDialog");
    const html = renderToStaticMarkup(withData(<AccountDialog />));
    expect(html).not.toContain(ADDRESS);
    expect(html).not.toContain("have no real value");
    expect(html).not.toContain("Your Cards");
    const order = ["4swU…KWhR", "USDC balance", "Get 100 devnet USDC", "Disconnect"].map((t) =>
      html.indexOf(t),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("the footer strip", () => {
  it("offers no funding action on the read-only wallet preview, even with a remembered demo wallet", async () => {
    const { DevnetStrip } = await import("../src/components/DevnetStrip");
    mocks.path = "/check-wallet";
    try {
      expect(renderToStaticMarkup(withData(<DevnetStrip />))).toBe("");
    } finally {
      mocks.path = "/";
    }
  });
  it("has no Devnet badge and no balance, and keeps the devnet USDC button, the demo note and Forget it", async () => {
    const { DevnetStrip } = await import("../src/components/DevnetStrip");
    const html = renderToStaticMarkup(withData(<DevnetStrip />));
    expect(html).not.toContain('class="tag"');
    expect(html).not.toContain("Balance");
    expect(html).not.toContain("Reading balance");
    expect(html).toContain("Get 100 devnet USDC");
    expect(html).toContain("Demo wallet:");
    expect(html).toContain("Forget it");
  });
  it("stays away from the markets: nothing on Predictions, where the account dialog keeps the devnet USDC button", async () => {
    const { DevnetStrip } = await import("../src/components/DevnetStrip");
    mocks.path = "/predictions";
    expect(renderToStaticMarkup(withData(<DevnetStrip />))).toBe("");
    mocks.path = "/cards";
    expect(renderToStaticMarkup(withData(<DevnetStrip />))).toContain("Demo wallet:");
    mocks.path = "/";
  });
});

describe("the header menu's Copy address", () => {
  it("confirms with a toast and opens nothing when the copy works", async () => {
    const toast = vi.fn();
    const showAddress = vi.fn();
    await copyFromMenu(ADDRESS, { writeText: () => Promise.resolve() }, { toast, showAddress });
    expect(toast).toHaveBeenCalledWith("Address copied");
    expect(showAddress).not.toHaveBeenCalled();
  });
  it("opens the Account dialog showing the full address when the clipboard is blocked", async () => {
    const toast = vi.fn();
    const showAddress = vi.fn();
    await copyFromMenu(
      ADDRESS,
      { writeText: () => Promise.reject(new Error("denied")) },
      { toast, showAddress },
    );
    expect(showAddress).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
    await copyFromMenu(ADDRESS, undefined, { toast, showAddress });
    expect(showAddress).toHaveBeenCalledTimes(2);
  });
});
