import { describe, expect, it } from "vitest";
import { type CoinGecko, createCoinGecko } from "@/server/coingecko";
import { type Rpc, readVerdicts } from "@/server/tokenVerdicts";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const ANA = "6YydC5X7HdL6rSEZ4SXD8cj3qTHL2QNtR51mYXRoSXdA";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const NFT = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

/** A token account as `getTokenAccountsByOwner` with `jsonParsed` returns it. */
const account = (mint: string, amount: bigint, decimals: number, state = "initialized") => ({
  pubkey: `acct-${mint.slice(0, 6)}-${state}`,
  account: {
    data: {
      program: "spl-token",
      parsed: {
        type: "account",
        info: { mint, owner: ANA, state, tokenAmount: { amount: String(amount), decimals } },
      },
    },
  },
});

/**
 * Ana's wallet: 8 USDC, 0.4 SOL, 10,000 mihao and 5,000,000 XORA (Token-2022), 1,000 TROLL in a frozen account, 500 of a
 * token no market lists, a Card-like token with no decimals and an empty account.
 */
function anaRpc(): Rpc & { calls: string[] } {
  const calls: string[] = [];
  const rpc = async (method: string, params: unknown[]) => {
    calls.push(method);
    if (method === "getBalance") return { context: { slot: 1 }, value: 400_000_000 };
    if (method === "getTokenAccountsByOwner") {
      const program = (params[1] as { programId: string }).programId;
      const value =
        program === TOKEN
          ? [
              account(MINTS.usdc, 8_000_000n, 6),
              account(MINTS.troll, 1_000_000_000n, 6, "frozen"),
              account(MINTS.unknown, 500_000_000n, 6),
              account(NFT, 1n, 0),
              account(MINTS.sol, 0n, 9),
            ]
          : program === TOKEN_2022
            ? [account(MINTS.mihao, 10_000_000_000n, 6), account(MINTS.xora, 5_000_000_000_000n, 6)]
            : [];
      return { context: { slot: 1 }, value };
    }
    throw new Error(`unexpected ${method}`);
  };
  return Object.assign(rpc, { calls });
}

async function anaReport(due = 20_200_000n) {
  const fake = coinGeckoFake();
  const coingecko = createCoinGecko({
    keys: { demo: "demo-key-111" },
    fetch: fake.fetch,
    now: () => RECORDED_AT,
  });
  const rpc = anaRpc();
  const report = await readVerdicts(
    { wallet: ANA, due, currency: "brl", locale: "pt-BR" },
    { coingecko, rpc, now: () => RECORDED_AT },
  );
  return { report, fake, rpc };
}

describe("the verdicts for Ana's wallet when she owes 20.20 USDC", () => {
  it("finds her 12.20 USDC short, R$ 68,20 at USDC's recorded R$5.59", async () => {
    const { report } = await anaReport();
    expect(report).toMatchObject({
      due: "20200000",
      usdcHeld: "8000000",
      short: "12200000",
      gap: "R$ 68,20",
    });
  });

  it("gives what she owes and the 8 USDC she holds in reais too: R$ 112,92 and R$ 44,72", async () => {
    const { report } = await anaReport();
    expect(report.dueLocal).toBe("R$\u00a0112,92");
    expect(report.heldLocal).toBe("R$\u00a044,72");
  });

  it("gives each token CoinGecko's picture of it, and none for a token CoinGecko doesn't list", async () => {
    const { report } = await anaReport();
    const by = Object.fromEntries(report.tokens.map((t) => [t.symbol, t.image]));
    expect(by.SOL).toBe("https://coin-images.coingecko.com/coins/images/21629/large/solana.jpg?1696520989");
    expect(by["6Mv4…gQX8"]).toBeUndefined();
  });

  it("lists every token she holds with a value, those that can pay first and the largest first", async () => {
    const { report } = await anaReport();
    expect(report.tokens.map((t) => [t.symbol, t.verdict])).toEqual([
      ["mihao", "can-pay"],
      ["SOL", "can-pay"],
      ["XORA", "cant-pay"],
      ["TROLL", "cant-pay"],
      ["6Mv4…gQX8", "cant-pay"],
    ]);
  });

  it("gives each one's value, reason and, where it can pay, the cost in reais", async () => {
    const { report } = await anaReport();
    const by = Object.fromEntries(report.tokens.map((t) => [t.symbol, t]));
    // 10,000 mihao at $0.00495029 is $49.50, R$276,84 at 5.59 / 0.999575 reais a dollar
    expect(by.mihao).toMatchObject({
      mint: MINTS.mihao,
      amount: "10000000000",
      decimals: 6,
      value: "R$ 276,84",
      reason: "Worth R$ 276,84. About R$ 68,20 of it covers the gap.",
      cost: "R$ 68,20",
      previewCost: "R$ 70,25",
    });
    // SOL keeps 0.02 for fees: 0.38 SOL is $27.43; the gap's $12.1948 is 0.16893 SOL
    expect(by.SOL).toMatchObject({ mint: MINTS.sol, amount: "380000000", decimals: 9, value: "R$ 153,41" });
    expect(Number(by.SOL?.spend) / 1e9).toBeCloseTo(0.16893, 5);
    expect(by.XORA?.reason).toBe("Its market opened 27 hours ago: too new to trust its price.");
    expect(by.TROLL?.reason).toBe("It is frozen in your wallet, so it can't be sold.");
    expect(by["6Mv4…gQX8"]).toMatchObject({ reason: "No market trades it.", value: "R$ 0,00" });
    expect(by.XORA?.cost).toBeUndefined();
  });

  it("reads safety checks only for tokens that passed every other rule: mihao and XORA, not SOL or the frozen TROLL", async () => {
    const { fake } = await anaReport();
    const base = "https://api.coingecko.com/api/v3/onchain/networks/solana/tokens";
    expect(fake.asked.filter((u) => /\/(info|pools\?page=1)$/.test(u)).sort()).toEqual(
      [
        `${base}/${MINTS.mihao}/info`,
        `${base}/${MINTS.mihao}/pools?page=1`,
        `${base}/${MINTS.xora}/info`,
        `${base}/${MINTS.xora}/pools?page=1`,
      ].sort(),
    );
  });

  it("reads her holdings with three RPC calls: SOL and both token programs", async () => {
    const { rpc } = await anaReport();
    expect(rpc.calls.sort()).toEqual(["getBalance", "getTokenAccountsByOwner", "getTokenAccountsByOwner"]);
  });

  it("lists nothing to pay with when her USDC already covers what is due", async () => {
    const { report, fake } = await anaReport(5_000_000n);
    expect(report).toMatchObject({ short: "0", tokens: [] });
    expect(fake.asked.filter((u) => u.includes("/onchain/"))).toEqual([]);
  });

  it("credits the data to CoinGecko with one of its listed wordings and its link", async () => {
    const { report } = await anaReport();
    expect(report.attribution).toEqual({
      text: "Powered by CoinGecko API",
      url: "https://www.coingecko.com/en/api?utm_source=kasor&utm_medium=referral",
    });
  });
});

describe("a wallet with many tokens", () => {
  // 95 made-up tokens, each 1,000 units at $1 with deep, settled markets: every one could pay a 12.20 USDC gap.
  const mints = Array.from({ length: 95 }, (_, i) => `Mint${String(i).padStart(2, "0")}${"1".repeat(36)}`);
  const rpc: Rpc = async (method, params) => {
    if (method === "getBalance") return { value: 0 };
    const program = (params[1] as { programId: string }).programId;
    return { value: program === TOKEN ? mints.map((m) => account(m, 1_000_000_000n, 6)) : [] };
  };
  const safetyReads: string[] = [];
  const coingecko = {
    markets: async (asked: string[]) =>
      new Map(asked.map((m) => [m, { symbol: m.slice(0, 6), priceUsd: 1, reserveUsd: 10_000_000 }])),
    safety: async (m: string) => {
      safetyReads.push(m);
      return { honeypot: false, top10Pct: 20, firstPoolAt: Date.parse("2025-01-01T00:00:00Z") };
    },
    usdcPrice: async () => ({ usd: 1, local: 1 }),
  } as unknown as CoinGecko;

  it("lists 90 of them and says how many more it left out", async () => {
    const report = await readVerdicts(
      { wallet: ANA, due: 12_200_000n, currency: "usd", locale: "en-US" },
      { coingecko, rpc, now: () => RECORDED_AT },
    );
    expect(report.tokens).toHaveLength(90);
    expect(report.notListed).toBe(5);
  });

  it("reads safety checks for the 25 most valuable and says plainly that the rest were not checked", async () => {
    safetyReads.length = 0;
    const report = await readVerdicts(
      { wallet: ANA, due: 12_200_000n, currency: "usd", locale: "en-US" },
      { coingecko, rpc, now: () => RECORDED_AT },
    );
    expect(safetyReads).toHaveLength(25);
    expect(report.tokens.filter((t) => t.verdict === "can-pay")).toHaveLength(25);
    expect(report.tokens.filter((t) => t.reason.startsWith("Not checked:"))).toHaveLength(65);
  });
});

describe("each token's picture", () => {
  it("passes on CoinGecko's and GeckoTerminal's own image addresses", async () => {
    const { report } = await anaReport();
    const image = (symbol: string) => report.tokens.find((t) => t.symbol === symbol)?.image;
    expect(image("SOL")).toBe(
      "https://coin-images.coingecko.com/coins/images/21629/large/solana.jpg?1696520989",
    );
    expect(image("XORA")).toBe("https://assets.geckoterminal.com/3hzzus2n9r4fesyk0d44ngyuky8t");
  });
});
