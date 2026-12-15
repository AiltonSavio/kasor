import { describe, expect, it } from "vitest";
import { walletRows } from "../src/lib/wallet/rows";

describe("the connect dialog's rows", () => {
  it("with no wallet detected, the demo wallet is the only row", () => {
    expect(walletRows({ detected: [], devAvailable: false, demo: true })).toEqual([
      { kind: "demo", name: "Try with a demo wallet" },
    ]);
  });

  it("with two detected, one row each in the order the browser reports, then the demo wallet", () => {
    const rows = walletRows({
      detected: [{ name: "Phantom", icon: "data:image/svg+xml;base64,AAA" }, { name: "Solflare" }],
      devAvailable: false,
      demo: true,
    });
    expect(rows.map((r) => `${r.kind}:${r.name}`)).toEqual([
      "wallet:Phantom",
      "wallet:Solflare",
      "demo:Try with a demo wallet",
    ]);
    expect(rows[0]).toMatchObject({ icon: "data:image/svg+xml;base64,AAA" });
  });

  it("the dev wallet sits between the detected wallets and the demo wallet", () => {
    const rows = walletRows({ detected: [{ name: "Phantom" }], devAvailable: true, demo: true });
    expect(rows.map((r) => r.kind)).toEqual(["wallet", "dev", "demo"]);
  });

  it("the phone's wallets, reached through Mobile Wallet Adapter, read as words a Player knows", () => {
    const rows = walletRows({
      detected: [{ name: "Mobile Wallet Adapter" }, { name: "Phantom" }],
      devAvailable: false,
      demo: false,
    });
    expect(rows).toEqual([
      { kind: "wallet", name: "Mobile Wallet Adapter", label: "Wallet app on this phone", icon: undefined },
      { kind: "wallet", name: "Phantom", label: "Phantom", icon: undefined },
    ]);
  });

  it("a mainnet build with nothing detected has no row", () => {
    expect(walletRows({ detected: [], devAvailable: false, demo: false })).toEqual([]);
  });
});

describe("the connect sheet with no wallet installed (QA P1)", () => {
  it("says no wallet was found and sizes itself to its content when the demo wallet is the only row", async () => {
    const { connectSheet } = await import("../src/lib/wallet/rows");
    const rows = walletRows({ detected: [], devAvailable: false, demo: true });
    expect(connectSheet(rows)).toEqual({ noWalletFound: true, tall: false });
  });
  it("keeps a single detected wallet in a short sheet even with the demo option", async () => {
    const { connectSheet } = await import("../src/lib/wallet/rows");
    const rows = walletRows({ detected: [{ name: "Phantom" }], devAvailable: false, demo: true });
    expect(connectSheet(rows)).toEqual({ noWalletFound: false, tall: false });
  });
  it("keeps the tall list for multiple detected wallets", async () => {
    const { connectSheet } = await import("../src/lib/wallet/rows");
    const rows = walletRows({
      detected: [{ name: "Phantom" }, { name: "Solflare" }],
      devAvailable: false,
      demo: false,
    });
    expect(connectSheet(rows)).toEqual({ noWalletFound: false, tall: true });
  });
  it("says it too when there is no row at all", async () => {
    const { connectSheet } = await import("../src/lib/wallet/rows");
    expect(connectSheet([])).toEqual({ noWalletFound: true, tall: false });
  });
});
