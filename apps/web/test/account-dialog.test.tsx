import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountHead } from "../src/components/AccountHead";
import { accountMenuReducer, copyAddress, initialMenu } from "../src/lib/accountMenu";

const ADDRESS = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const LONGEST = "WWWW...WWWW";

const head = (over: Partial<Parameters<typeof AccountHead>[0]> = {}) =>
  renderToStaticMarkup(
    <AccountHead
      address={ADDRESS}
      devnet
      copied={false}
      blocked={false}
      onCopy={() => undefined}
      {...over}
    />,
  );

describe("the account dialog's address line", () => {
  it("shows the short address, the Devnet badge and a copy icon, and never the full address", () => {
    const html = head();
    expect(html).toContain("4swU...KWhR");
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
    expect(html).toContain('aria-label="Copy address"');
    expect(html).not.toContain(ADDRESS);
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
}));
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
    balance: 100_000_000n,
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
    const html = renderToStaticMarkup(<AccountDialog />);
    expect(html).not.toContain(ADDRESS);
    expect(html).not.toContain("have no real value");
    expect(html).not.toContain("Your Cards");
    const order = ["4swU...KWhR", "USDC balance", "Get 100 devnet USDC", "Disconnect"].map((t) =>
      html.indexOf(t),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("the footer strip", () => {
  it("has no Devnet badge and no balance, and keeps the devnet USDC button, the demo note and Forget it", async () => {
    const { DevnetStrip } = await import("../src/components/DevnetStrip");
    const html = renderToStaticMarkup(<DevnetStrip />);
    expect(html).not.toContain('class="tag"');
    expect(html).not.toContain("Balance");
    expect(html).not.toContain("Reading balance");
    expect(html).toContain("Get 100 devnet USDC");
    expect(html).toContain("Demo wallet:");
    expect(html).toContain("Forget it");
  });
});
