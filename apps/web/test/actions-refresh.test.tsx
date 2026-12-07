// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "./helpers/dataRoot";

const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const CARD = "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z";
const reads = vi.hoisted(() => ({ usdc: 0, loans: 0, owned: 0, cardLoan: 0, sent: [] as string[] }));

// The chain as the page sees it: a transaction this page confirms is announced, as `sendAndConfirm` and
// `confirmSignature` do (test/confirmed.test.ts), and every read is counted.
vi.mock("../src/lib/chain", async (original) => {
  const { announceConfirmed } = await import("../src/lib/confirmed");
  const confirm = (what: string) => async () => {
    reads.sent.push(what);
    announceConfirmed();
    return "5".repeat(87);
  };
  return {
    ...(await original<typeof import("../src/lib/chain")>()),
    sendAndConfirm: vi.fn(confirm("sendAndConfirm")),
    confirmSignature: vi.fn(confirm("confirmSignature")),
    usdcBalance: async () => {
      reads.usdc++;
      return 0n;
    },
    rpc: {
      getLatestBlockhash: () => ({
        send: async () => ({
          value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 9n },
        }),
      }),
    },
  };
});
vi.mock("../src/lib/loans", async (original) => ({
  ...(await original<typeof import("../src/lib/loans")>()),
  fetchPlayerLoans: async () => {
    reads.loans++;
    return [];
  },
  fetchLoanForCard: async () => {
    reads.cardLoan++;
    return undefined;
  },
}));
vi.mock("../src/lib/cards", async (original) => ({
  ...(await original<typeof import("../src/lib/cards")>()),
  fetchOwnedCards: async () => {
    reads.owned++;
    return [];
  },
}));

const { WalletProvider, useWallet } = await import("../src/components/WalletContext");
const { RefreshWalletReads } = await import("../src/lib/data/DataProvider");
const { useYours, cardLoanRead } = await import("../src/lib/data/cards");
const { useUsdcBalance } = await import("../src/lib/data/wallet");
const { useQuery } = await import("@tanstack/react-query");

const wallet = {
  name: "Test wallet",
  address: PLAYER,
  signTransaction: async (bytes: Uint8Array) => bytes,
} as never;

function Screen() {
  const { wallet: shown, chooseWallet } = useWallet();
  useEffect(() => chooseWallet(wallet), [chooseWallet]);
  useUsdcBalance(shown?.address);
  useYours(shown?.address);
  useQuery(cardLoanRead(CARD));
  return null;
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
let root: Root;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(reads, { usdc: 0, loans: 0, owned: 0, cardLoan: 0, sent: [] });
  root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <WalletProvider>
        <RefreshWalletReads />
        <Screen />
      </WalletProvider>,
    ),
  );
  await flush();
  await flush();
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

/** Runs an action, then says which reads were asked again. */
async function readsAfter(action: () => Promise<unknown>) {
  const before = { ...reads };
  await act(async () => void (await action().catch(() => undefined)));
  await flush();
  await flush();
  return {
    balance: reads.usdc - before.usdc,
    cards: Math.min(reads.loans - before.loans, reads.owned - before.owned),
    cardsLoan: reads.cardLoan - before.cardLoan,
  };
}

const refreshed = { balance: 1, cards: 1, cardsLoan: 1 };

describe("after each of the Player's actions, the balance and the Card list are read again at once", () => {
  it("sell: the buyback is confirmed on this page", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(
        url.endsWith("/buyback")
          ? { serializedTransaction: "AQ==", refundAmount: "21000000" }
          : { signature: "5".repeat(87), confirmationStatus: "confirmed" },
      ),
    );
    const { sellCard } = await import("../src/lib/flow");
    expect(await readsAfter(() => sellCard(wallet, CARD))).toEqual(refreshed);
    expect(reads.sent).toEqual(["confirmSignature"]);
  });

  it("borrow: the deposit and the Draw are each confirmed on this page", async () => {
    const { sendDraw } = await import("../src/lib/draw");
    expect(await readsAfter(() => sendDraw(new Uint8Array([1]), 9n))).toEqual(refreshed);
    expect(reads.sent).toEqual(["sendAndConfirm"]);
  });

  it("repay and give up: the Exit is confirmed on this page", async () => {
    const { sendExit } = await import("../src/lib/exitChain");
    expect(await readsAfter(() => sendExit(new Uint8Array([1])))).toEqual(refreshed);
    expect(reads.sent).toEqual(["sendAndConfirm"]);
  });

  it("collect: the claim is confirmed on this page", async () => {
    const { collectClaim } = await import("../src/lib/claim");
    expect(await readsAfter(() => collectClaim(wallet))).toEqual(refreshed);
    expect(reads.sent).toEqual(["sendAndConfirm"]);
  });

  // rip: its payment is confirmed by the seller, not this page; test/pack-payment-before-rip.test.tsx checks the rip
  // reads the balance again itself.

  it("keep: Your Cards reads the Card list again when it opens", async () => {
    const before = { ...reads };
    act(() => root.unmount());
    root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(
        <WalletProvider>
          <Screen />
        </WalletProvider>,
      ),
    );
    await flush();
    await flush();
    expect(reads.loans - before.loans).toBe(1);
    expect(reads.owned - before.owned).toBe(1);
  });
});
