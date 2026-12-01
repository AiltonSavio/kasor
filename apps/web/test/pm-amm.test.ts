import { describe, expect, it } from "vitest";
import { NETWORKS } from "../src/lib/config";
import {
  DEV_LOAN,
  DEV_MARKET,
  eligibleMarket,
  fundingRoute,
  MAIN_USDC,
  marketQuote,
} from "../src/lib/pm/market";

const market = {
  start: 100,
  end: 43300,
  last: 100,
  liquidity: 10000000 * Math.sqrt((2 * Math.PI) / 43200),
  yes: 10000000,
  no: 10000000,
  winner: 0,
  title: "YES or NO",
  market: "market",
  mint: DEV_MARKET,
  creator: "builder",
};
describe("Kasor Prediction", () => {
  it("only spends the same USDC that the Loan supplied", () => {
    expect(() => fundingRoute("devnet", DEV_LOAN, DEV_MARKET)).toThrow(
      "This market takes a different currency from your Loan.",
    );
    expect(fundingRoute("devnet", DEV_LOAN, DEV_LOAN)).toBe("direct");
    expect(fundingRoute("mainnet", MAIN_USDC, MAIN_USDC)).toBe("direct");
    expect(() => fundingRoute("mainnet", DEV_LOAN, MAIN_USDC)).toThrow(
      "This market takes a different currency from your Loan.",
    );
  });
  it("names the same Loan currency as the app's network table, so the operator script and the app agree", () => {
    expect(DEV_LOAN).toBe(NETWORKS.devnet.usdcMint);
    expect(MAIN_USDC).toBe(NETWORKS.mainnet.usdcMint);
  });
  it("quotes a funded builder market independently of a Loan or its deadline", () => {
    expect(eligibleMarket(market, "builder", 200)).toBe(true);
    expect(eligibleMarket(market, "another", 200)).toBe(false);
    expect(eligibleMarket({ ...market, end: 500 }, "builder", 200)).toBe(false);
    expect(eligibleMarket(market, "builder", 43300)).toBe(false);
    // a title with a word a Player never reads is left out, as an event from any other feed is
    expect(eligibleMarket({ ...market, title: "Will the final end in a Draw?" }, "builder", 200)).toBe(false);
    const quote = marketQuote(market, "yes", 1000000, 200);
    expect(quote.fee).toBe(20000);
    expect(quote.price).toBeCloseTo(0.5);
    expect(quote.payout).toBeGreaterThan(1000000);
    expect(quote.payout).toBeLessThan(1960000);
  });
});

it("keeps the latest Loan associated with a Card when an older prediction is claimed later", async () => {
  const { remember } = await import("../src/lib/pm/position");
  const { lastLoan } = await import("../src/lib/loanRef");
  const map = new Map<string, string>();
  const store = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, v: string) => map.set(key, v),
  };
  const { vi } = await import("vitest");
  vi.stubGlobal("localStorage", store);
  try {
    const card = "card",
      first = { card, loanNumber: 1n },
      second = { card, loanNumber: 2n };
    const position = {
      market: "market",
      title: "Question?",
      side: "yes" as const,
      minimum: 1,
      owner: "wallet",
    };
    remember(first, position);
    remember(second, position);
    remember(first, { ...position, claim: "receipt" });
    expect(lastLoan(card)?.loanNumber).toBe(2n);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("recovers both wallet sides after local history is cleared, including a resolved winning market", async () => {
  const { unlinkedHoldings } = await import("../src/lib/pm/holdings");
  const market = { market: "m", title: "Question?", yes: "Y", no: "N" };
  const balances = new Set(["Y", "N", "unrelated"]);
  expect(unlinkedHoldings([market], balances, []).map((p) => p.side)).toEqual(["yes", "no"]);
  expect(unlinkedHoldings([market], balances, [{ market: "m", side: "no" }]).map((p) => p.side)).toEqual([
    "yes",
  ]);
});

it("keeps swap and claim confirmations usable when history storage is unavailable", async () => {
  const { vi } = await import("vitest");
  const { remember } = await import("../src/lib/pm/position");
  vi.stubGlobal("localStorage", {
    setItem() {
      throw new Error("Storage unavailable");
    },
  });
  const ref = { card: "c", loanNumber: 1n };
  const position = { market: "m", title: "Question?", side: "yes" as const, owner: "w" };
  try {
    for (const receipt of [{}, { signature: "swap" }, { signature: "swap", claim: "claim" }]) {
      expect(() => remember(ref, { ...position, ...receipt })).not.toThrow();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses the wallet balance for every Loan sharing a resolved market side", async () => {
  const { closedPositionSides } = await import("../src/lib/pm/holdings");
  const row = { market: "m", yes: "y", no: "n", winner: 1 };
  expect(closedPositionSides([row], new Set(["y", "n"]))).toEqual({ "m:no": "Lost" });
  expect(closedPositionSides([row], new Set(["n"]))).toEqual({
    "m:yes": "No winning tokens left",
    "m:no": "Lost",
  });
  expect(closedPositionSides([{ ...row, winner: 0 }], new Set())).toEqual({});
});

describe("the swap a Loan pays for", () => {
  const ref = { card: "card", loanNumber: 7n };
  const position = { market: "market", title: "Question?", side: "yes" as const, owner: "wallet" };
  const signedSwap = { signature: "sig", lastValidBlockHeight: 100n };
  const pending = { signature: "sig", lastValidBlockHeight: "100", via: "swap" };
  const withStore = async (run: (map: Map<string, string>) => Promise<void>) => {
    const { vi } = await import("vitest");
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, v: string) => map.set(key, v),
    });
    try {
      await run(map);
    } finally {
      vi.unstubAllGlobals();
    }
  };

  it("never signed (declined, or the Player left the wait): nothing was sent and nothing is written", async () => {
    const { buyForLoan, remembered } = await import("../src/lib/pm/position");
    await withStore(async () => {
      let sends = 0;
      const result = await buyForLoan(ref, position, {
        sign: async () => {
          throw new Error("The Player left this wait before the transaction was sent.");
        },
        send: async () => {
          sends++;
          return "swap";
        },
      });
      expect(result).toEqual({ placed: false, maybe: false });
      expect(sends).toBe(0);
      expect(remembered(ref)).toBeNull();
    });
  });

  // Ticket 46, second review: a swap is pending under its signature before it is sent, so a tab closed mid-send never leaves a
  // record that offers the same bet again.
  it("signed: pending under its signature while it is sent, then the position with its swap once confirmed", async () => {
    const { buyForLoan, remembered } = await import("../src/lib/pm/position");
    await withStore(async () => {
      let whileSending: unknown;
      const result = await buyForLoan(ref, position, {
        sign: async () => signedSwap,
        send: async () => {
          whileSending = remembered(ref);
          return "swap";
        },
      });
      expect(whileSending).toEqual({ ...position, pending });
      expect(result).toEqual({ placed: true, signature: "swap" });
      expect(remembered(ref)).toEqual({ ...position, signature: "swap" });
    });
  });

  it("signed but the answer was lost, or our proxy answered 502: it stays pending, never offered again", async () => {
    const { buyForLoan, remembered } = await import("../src/lib/pm/position");
    const { SendMaybeLanded } = await import("../src/lib/rpcRetry");
    const { SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } = await import("@solana/kit");
    for (const failure of [
      new SendMaybeLanded(),
      new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
        headers: new Headers(),
        message: "Bad Gateway",
        statusCode: 502,
      }),
    ]) {
      await withStore(async () => {
        const result = await buyForLoan(ref, position, {
          sign: async () => signedSwap,
          send: async () => {
            throw failure;
          },
        });
        expect(result).toEqual({ placed: false, maybe: true });
        expect(remembered(ref)).toEqual({ ...position, pending });
      });
    }
  });

  it("signed but refused by the chain (no SOL for the token account, a price past the minimum): still to buy", async () => {
    const { buyForLoan, remembered } = await import("../src/lib/pm/position");
    const { ON_CHAIN_FAILURE } = await import("../src/lib/rpcRetry");
    await withStore(async () => {
      const result = await buyForLoan(ref, position, {
        sign: async () => signedSwap,
        send: async () => {
          throw new Error(ON_CHAIN_FAILURE);
        },
      });
      expect(result).toEqual({ placed: false, maybe: false });
      expect(remembered(ref)).toEqual({ ...position, unplaced: true });
    });
  });
});

it("reads the chain through the app's own RPC, whose browser address is a path on the page's origin", async () => {
  const { rpcEndpoint } = await import("../src/lib/pm/settings");
  expect(rpcEndpoint("/api/rpc", "https://kasor.example")).toBe("https://kasor.example/api/rpc");
  expect(rpcEndpoint("https://api.devnet.solana.com", "https://kasor.example")).toBe(
    "https://api.devnet.solana.com",
  );
  expect(rpcEndpoint("https://api.devnet.solana.com", undefined)).toBe("https://api.devnet.solana.com");
});

it("lists a position from a closed Loan until three days after its market closed, once nothing more can happen to it", async () => {
  const { listsClosedPosition } = await import("../src/lib/pm/position");
  const day = 86_400;
  const position = { market: "m", title: "Question?", side: "yes" as const, owner: "w", end: 1000 };
  expect(listsClosedPosition(position, false, 1000 + 30 * day)).toBe(true);
  expect(listsClosedPosition(position, true, 1000 + 2 * day)).toBe(true);
  expect(listsClosedPosition(position, true, 1000 + 3 * day)).toBe(false);
  // a record from before the close was kept has no date to count from
  expect(listsClosedPosition({ ...position, end: undefined }, true, 1000 + 30 * day)).toBe(true);
});

it("checks the cluster once, not on every read of a position", async () => {
  const { memoClient } = await import("../src/lib/pm/settings");
  let connects = 0;
  const client = memoClient(async () => {
    connects++;
    if (connects === 1) throw new Error("offline");
    return "client";
  });
  await expect(client()).rejects.toThrow("offline");
  expect(await client()).toBe("client");
  expect(await client()).toBe("client");
  expect(connects).toBe(2);
});
