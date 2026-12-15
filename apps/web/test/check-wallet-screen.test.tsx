// @vitest-environment happy-dom

import { getWallets } from "@wallet-standard/app";
import type { Wallet } from "@wallet-standard/base";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PreviewVerdicts } from "../src/components/PreviewVerdicts";
import { WalletPreview } from "../src/components/WalletPreview";
import { ATTRIBUTION } from "../src/lib/coingeckoCredit";
import type { VerdictsReport } from "../src/server/tokenVerdicts";
import recorded from "./fixtures/wallet-preview/quote.json";

const build = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("The wallet preview tried to build a transaction");
  }),
);
vi.mock("@solana/kit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@solana/kit")>()),
  createTransactionMessage: build,
  compileTransaction: build,
}));
vi.mock("@solana/web3.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@solana/web3.js")>()),
  Transaction: build,
  TransactionMessage: build,
  VersionedTransaction: build,
}));

it.each([false, true])(
  "checks and quotes without signing or building, with signing support %s",
  async (canSign) => {
    const wallet = "11111111111111111111111111111111";
    const connect = vi.fn(async () => ({ accounts: [{ address: wallet, chains: ["solana:mainnet"] }] }));
    const sign = vi.fn(() => {
      throw new Error("The wallet preview requested a signature");
    });
    const leave = getWallets().register({
      name: "Judge wallet",
      chains: ["solana:mainnet"],
      features: {
        "standard:connect": { connect },
        ...(canSign ? { "solana:signTransaction": { signTransaction: sign } } : {}),
      },
    } as unknown as Wallet);
    const calls: string[] = [];
    const read = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      const q = new URL(url, "http://localhost");
      calls.push(q.pathname);
      if (q.pathname === "/swap/v1/quote") return Response.json(recorded);
      expect(q.pathname).toBe("/api/tokens/verdicts");
      expect(q.searchParams.get("wallet")).toBe(wallet);
      expect(q.searchParams.get("due")).toBe("25000000");
      return Response.json({
        wallet,
        due: "25000000",
        usdcHeld: "12800000",
        short: "12200000",
        gap: "$12.20",
        currency: "usd",
        notListed: 0,
        attribution: { text: "Powered by CoinGecko API", url: "https://www.coingecko.com/en/api" },
        tokens: [
          {
            mint: recorded.inputMint,
            symbol: "mihao",
            spend: "2500000000",
            amount: recorded.inAmount,
            decimals: 6,
            verdict: "can-pay",
            reason: "This token can cover the gap.",
            value: "$14.00",
            cost: "$12.30",
            previewCost: "$12.55",
          },
        ],
      });
    });
    vi.stubGlobal("fetch", read);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const press = async (label: string) => {
      const named = (b: HTMLButtonElement) => {
        const copy = b.cloneNode(true) as HTMLElement;
        for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
        return copy.textContent?.trim();
      };
      const btn = [...host.querySelectorAll("button")].find((b) => named(b) === label);
      expect(btn, label).toBeDefined();
      await act(async () => btn?.click());
    };
    try {
      await act(async () => root.render(<WalletPreview />));
      const check = host.querySelector<HTMLButtonElement>("button[type=submit]");
      expect(check?.disabled).toBe(true);
      expect(host.querySelector(".preview-receipt"), "no results panel before Check wallet").toBeNull();
      await press("Connect wallet");
      await press("Judge wallet");
      expect(check?.disabled).toBe(false);
      await press("Check wallet");
      expect(host.querySelector(".preview-receipt .preview-results")).not.toBeNull();
      expect(host.textContent).toContain("Can pay");
      await press("Get quote");
      expect(host.textContent).toContain("12.385101 USDC");
      expect(connect).toHaveBeenCalledOnce();
      expect(build).not.toHaveBeenCalled();
      expect(sign).not.toHaveBeenCalled();
      expect(host.querySelector(".preview-quote")?.textContent).toContain("$12.55");
      expect(host.querySelector(".preview-outcome.covers")?.textContent).toBe(
        "The minimum covers the gap. Any extra stays as USDC.",
      );
      expect(calls).toEqual(["/api/tokens/verdicts", "/swap/v1/quote"]);
    } finally {
      act(() => root.unmount());
      host.remove();
      leave();
      vi.unstubAllGlobals();
    }
  },
);

it("says nothing of unpriced tokens when the wallet's USDC already covers the amount", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const report = {
    wallet: "11111111111111111111111111111111",
    due: "25000000",
    usdcHeld: "1323977297",
    short: "0",
    gap: "$0.00",
    dueLocal: "$25.00",
    heldLocal: "$1,323.98",
    currency: "usd",
    notListed: 227,
    attribution: ATTRIBUTION,
    tokens: [],
  } satisfies VerdictsReport;
  try {
    await act(async () => root.render(<PreviewVerdicts report={report} />));
    expect(host.textContent).toContain("USDC covers this amount");
    expect(host.textContent).not.toMatch(/priced/);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
