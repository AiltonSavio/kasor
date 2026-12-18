import { describe, expect, it } from "vitest";
import { type CoinGecko, createCoinGecko } from "@/server/coingecko";
import {
  type Rpc,
  readCreatorHoldings,
  readHeldTokens,
  readUnfilteredHoldings,
  readVerdicts,
} from "@/server/tokenVerdicts";
import brsMint from "./fixtures/brs-mint-mainnet.json";
import { address, ana, ben } from "./helpers/tokenCreator";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const ANA = "6YydC5X7HdL6rSEZ4SXD8cj3qTHL2QNtR51mYXRoSXdA";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const NFT = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

/** A token account as `getTokenAccountsByOwner` with `jsonParsed` returns it. */
const account = (mint: string, amount: bigint, decimals: number | string, state = "initialized") => ({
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

async function anaReport(due = 20_200_000n, cover?: "whole") {
  const fake = coinGeckoFake();
  const coingecko = createCoinGecko({
    keys: { demo: "demo-key-111" },
    fetch: fake.fetch,
    now: () => RECORDED_AT,
  });
  const rpc = anaRpc();
  const report = await readVerdicts(
    { wallet: ANA, due, currency: "brl", locale: "pt-BR", ...(cover ? { cover } : {}) },
    { coingecko, rpc },
  );
  return { report, fake, rpc };
}

describe("the verdicts for Ana's wallet when she owes 20.20 USDC", () => {
  it("finds her 12.20 USDC short, R$ 68,20 at USDC's recorded R$5.59", async () => {
    const { report } = await anaReport();
    expect(report).toMatchObject({
      incomplete: false,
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
      ["XORA", "can-pay"],
      ["mihao", "can-pay"],
      ["SOL", "can-pay"],
      ["TROLL", "cant-pay"],
      ["6Mv4…gQX8", "cant-pay"],
    ]);
  });

  it("gives each one's value, reason and, where it can pay, the cost in reais", async () => {
    const { report } = await anaReport();
    const by = Object.fromEntries(report.tokens.map((t) => [t.symbol, t]));
    expect(by.mihao).toMatchObject({
      mint: MINTS.mihao,
      amount: "10000000000",
      decimals: 6,
      value: "R$ 276,84",
      reason: "Worth R$ 276,84. About R$ 68,20 of it covers the gap.",
      cost: "R$ 68,20",
      previewCost: "R$ 70,25",
    });
    expect(by.SOL).toMatchObject({ mint: MINTS.sol, amount: "380000000", decimals: 9, value: "R$ 153,41" });
    expect(Number(by.SOL?.spend) / 1e9).toBeCloseTo(0.16893, 5);
    expect(by.TROLL?.reason).toBe("It is frozen in your wallet, so it can't be sold.");
    expect(by["6Mv4…gQX8"]).toMatchObject({ reason: "No market trades it.", value: "R$ 0,00" });
    expect(by.TROLL?.cost).toBeUndefined();
  });

  it("pays with XORA, whose market opened 27 hours before and which 185 wallets hold: its swap is what counts", async () => {
    const { report } = await anaReport();
    expect(report.tokens.find((t) => t.symbol === "XORA")).toMatchObject({
      verdict: "can-pay",
      reason: "Worth R$\u00a0298,15. About R$\u00a068,46 of it covers the gap.",
    });
  });

  it("asks CoinGecko for prices and markets only, never a token's checks", async () => {
    const { fake } = await anaReport();
    expect(fake.asked.filter((u) => /\/(info|pools\?page=1)$/.test(u))).toEqual([]);
    expect(fake.asked).toHaveLength(2);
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

describe("Ana pays a $6.95 Pack Split seat with a token, holding 8 USDC", () => {
  it("covers the whole seat with the token, though her USDC would pay it: R$ 38,85 at R$5.59", async () => {
    const { report } = await anaReport(6_950_000n, "whole");
    expect(report).toMatchObject({ due: "6950000", usdcHeld: "8000000", short: "6950000" });
    expect(report.gap.replace(/\s/g, " ")).toBe("R$ 38,85");
    expect(report.dueLocal.replace(/\s/g, " ")).toBe("R$ 38,85");
  });

  it("prices the seat in each token that can pay: about 0.0962 SOL or 1,403 mihao, R$ 38,85 in reais", async () => {
    const { report } = await anaReport(6_950_000n, "whole");
    const by = Object.fromEntries(report.tokens.map((t) => [t.symbol, t]));
    expect(by.SOL?.verdict).toBe("can-pay");
    expect(Number(by.SOL?.spend) / 1e9).toBeCloseTo(0.0962, 4);
    expect(by.SOL?.cost?.replace(/\s/g, " ")).toBe("R$ 38,85");
    expect(by.mihao?.verdict).toBe("can-pay");
    expect(Math.round(Number(by.mihao?.spend) / 1e6)).toBe(1403);
  });
});

describe("a wallet with many tokens", () => {
  const mints = Array.from({ length: 95 }, (_, i) => `Mint${String(i).padStart(2, "0")}${"1".repeat(36)}`);
  const rpc: Rpc = async (method, params) => {
    if (method === "getBalance") return { value: 0 };
    const program = (params[1] as { programId: string }).programId;
    return { value: program === TOKEN ? mints.map((m) => account(m, 1_000_000_000n, 6)) : [] };
  };
  const coingecko = {
    markets: async (asked: string[]) =>
      new Map(asked.map((m) => [m, { symbol: m.slice(0, 6), priceUsd: 1, reserveUsd: 10_000_000 }])),
    usdcPrice: async () => ({ usd: 1, local: 1 }),
  } as unknown as CoinGecko;

  it("lists 90 of them and says how many more it left out", async () => {
    const report = await readVerdicts(
      { wallet: ANA, due: 12_200_000n, currency: "usd", locale: "en-US" },
      { coingecko, rpc },
    );
    expect(report.tokens).toHaveLength(90);
    expect(report.notListed).toBe(5);
  });

  it("lets every one of them pay: no token waits on a check of its own", async () => {
    const report = await readVerdicts(
      { wallet: ANA, due: 12_200_000n, currency: "usd", locale: "en-US" },
      { coingecko, rpc },
    );
    expect(report.tokens.filter((t) => t.verdict === "can-pay")).toHaveLength(90);
  });
});

// A Player on kasor.app, 2026-12-18: 147.94 BRS ($26.05), no USDC, a $25 Pack. BRS was refused because ten wallets hold
// 99% of it; its trust score and its 166 holders would each have refused it next.
describe("a wallet holding only BRS buys a $25 Pack", () => {
  const holding = (amount = 147_940_000n, state = "initialized") => {
    const calls: string[] = [];
    const rpc: Rpc = async (method, params) => {
      calls.push(method);
      if (method === "getBalance") return { value: 20_000_000 };
      const program = (params[1] as { programId: string }).programId;
      return { value: program === TOKEN ? [account(MINTS.brs, amount, 6, state)] : [] };
    };
    return Object.assign(rpc, { calls });
  };
  const read = async (rpc = holding(), due = 25_000_000n) => {
    const fake = coinGeckoFake();
    const coingecko = createCoinGecko({ keys: { demo: "demo-key-111" }, fetch: fake.fetch });
    const report = await readVerdicts(
      { wallet: ANA, due, currency: "usd", locale: "en-US", mint: MINTS.brs },
      { coingecko, rpc },
    );
    return { report, fake, rpc };
  };

  it("is the token mainnet recorded: ten wallets hold 99%, 166 holders, trust 36, both authorities kept", async () => {
    const cg = createCoinGecko({ keys: { demo: "demo-key-111" }, fetch: coinGeckoFake().fetch });
    const checks = await cg.safety(MINTS.brs);
    expect(checks).toMatchObject({ top10Pct: 99.0955, holders: 166 });
    expect(checks?.trustScore).toBe(36);
    const mint = brsMint.result.value.data.parsed.info;
    expect(mint.mintAuthority).toBeTruthy();
    expect(mint.freezeAuthority).toBeTruthy();
  });

  it("offers BRS though its top pool holds only $608: worth $26.10, and about $25.16 of it covers the Pack", async () => {
    const { report } = await read();
    expect(report.tokens).toHaveLength(1);
    expect(report.tokens[0]).toMatchObject({
      symbol: "BRS",
      verdict: "can-pay",
      reason: "Worth $26.10. About $25.16 of it covers the gap.",
    });
  });

  it("reads neither BRS's checks nor its mint to decide", async () => {
    const { fake, rpc } = await read();
    expect(fake.asked.filter((u) => /\/(info|pools\?page=1)$/.test(u))).toEqual([]);
    expect(rpc.calls.sort()).toEqual(["getBalance", "getTokenAccountsByOwner", "getTokenAccountsByOwner"]);
  });

  it("is refused when her account for it is frozen, in those words", async () => {
    const { report } = await read(holding(147_940_000n, "frozen"));
    expect(report.tokens[0]).toMatchObject({
      verdict: "cant-pay",
      reason: "It is frozen in your wallet, so it can't be sold.",
    });
  });

  it("is refused for a $500 seat it is worth, which would move its $7,681 market 11.5%", async () => {
    const { report } = await read(holding(20_000_000_000n), 500_000_000n);
    expect(report.tokens[0]?.verdict).toBe("cant-pay");
    expect(report.tokens[0]?.reason).toBe(
      "Its market holds $7,680.85. Selling about $557.60 of it would move the price 11.5%: too much to pay with.",
    );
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

it("keeps CoinGecko names for the creator token list", async () => {
  const fake = coinGeckoFake();
  const coingecko = createCoinGecko({ keys: { demo: "d" }, fetch: fake.fetch, now: () => RECORDED_AT });
  const report = await readUnfilteredHoldings(
    { wallet: ANA, currency: "usd", locale: "en-US" },
    { rpc: anaRpc(), coingecko },
  );
  expect(report.tokens.some((t) => t.name)).toBe(true);
  expect(report.tokens.map((t) => t.mint)).toContain(NFT);
  expect(report.tokens.map((t) => t.mint)).toContain(MINTS.usdc);
  expect(report.tokens.find((t) => t.mint === MINTS.unknown)?.value).toBeUndefined();
  expect((await anaReport(1n, "whole")).report.tokens.some((t) => "name" in t)).toBe(false);
});
it("values all creator holdings, even below reserve, frozen, zero-decimal and beyond the payment cap", async () => {
  const rpc: Rpc = async (method, params) => ({
    value:
      method === "getBalance"
        ? 10000000
        : (params[1] as { programId: string }).programId === TOKEN
          ? [
              ...Array.from({ length: 95 }, (_, i) => account(`missing${i}`, 1n, 0)),
              account(NFT, 4n, 0),
              account(NFT, 6n, 0, "frozen"),
              account(MINTS.usdc, 3000000n, 6, "frozen"),
            ]
          : [],
  });
  const coingecko = {
    markets: async () =>
      new Map([NFT, MINTS.sol].map((m) => [m, { symbol: "A", priceUsd: 1, reserveUsd: 100 }])),
    usdcPrice: async () => ({ usd: 1, local: 1 }),
  } as unknown as CoinGecko;
  const { tokens } = await readUnfilteredHoldings(
    { wallet: ANA, currency: "usd", locale: "en-US" },
    { rpc, coingecko },
  );
  expect(tokens).toHaveLength(98);
  expect(tokens.slice(0, 3)).toMatchObject([
    { mint: NFT, valueUsd: 10 },
    { mint: MINTS.usdc, valueUsd: 3 },
    { mint: MINTS.sol, valueUsd: 0.01 },
  ]);
  expect(tokens.at(-1)).not.toHaveProperty("value");
});

it("lists only three in CoinGecko liquidity order on devnet", async () => {
  const fake = coinGeckoFake();
  const coingecko = createCoinGecko({ keys: { demo: "d" }, fetch: fake.fetch, now: () => RECORDED_AT });
  const request = { wallet: ANA, currency: "usd", locale: "en-US" };
  const all = await readUnfilteredHoldings(request, { rpc: anaRpc(), coingecko });
  const markets = await coingecko.markets(all.tokens.map((t) => t.mint));
  const top = all.tokens
    .sort((a, b) => (markets.get(b.mint)?.reserveUsd ?? 0) - (markets.get(a.mint)?.reserveUsd ?? 0))
    .slice(0, 3);
  expect(
    (await readCreatorHoldings(request, { rpc: anaRpc(), coingecko, network: "devnet" })).tokens,
  ).toEqual(top);
});
it("excludes held tokens without authority before taking the mainnet top three", async () => {
  const { syntheticClassic } = await import("./helpers/chainOwnership");
  const wallet = address(ben);
  const holdings = anaRpc();
  const rpc: Rpc = async (method, params) => {
    if (method !== "getMultipleAccounts") return holdings(method, params);
    const mint = (params[0] as string[])[1];
    return { value: syntheticClassic(mint, mint === NFT ? wallet : address(ana)) };
  };
  const fake = coinGeckoFake();
  const coingecko = createCoinGecko({ keys: { demo: "d" }, fetch: fake.fetch, now: () => RECORDED_AT });
  expect(
    (
      await readCreatorHoldings(
        { wallet, currency: "usd", locale: "en-US" },
        { rpc, coingecko, network: "mainnet" },
      )
    ).tokens.map((t) => t.mint),
  ).toEqual([NFT]);
});

it("coerces string decimals for creator holdings but flags them in payment reads", async () => {
  const rpc: Rpc = async (method, params) => ({
    value:
      method === "getBalance"
        ? 0
        : (params[1] as { programId: string }).programId === TOKEN
          ? [account(MINTS.usdc, 3000000n, "6")]
          : [],
  });
  const fake = coinGeckoFake();
  const coingecko = createCoinGecko({ keys: { demo: "d" }, fetch: fake.fetch, now: () => RECORDED_AT });
  const request = { wallet: ANA, currency: "usd", locale: "en-US" };
  const creator = await readUnfilteredHoldings(request, { rpc, coingecko });
  expect(creator.tokens).toMatchObject([
    { mint: MINTS.usdc, valueUsd: 3 * (await coingecko.usdcPrice("usd")).usd },
  ]);
  const payment = await readVerdicts({ ...request, due: 25000000n }, { rpc, coingecko });
  expect(payment).toMatchObject({ incomplete: true, usdcHeld: "0" });
});

describe("the tokens a wallet holds, for My tokens", () => {
  const request = { wallet: ANA, currency: "usd", locale: "en-US" };
  const recorded = () =>
    createCoinGecko({ keys: { demo: "d" }, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });

  it("lists what Ana holds under both token programs, never USDC, SOL or a collectible", async () => {
    const rpc = anaRpc();
    const report = await readHeldTokens(request, { rpc, coingecko: recorded() });
    expect(report.wallet).toBe(ANA);
    expect(report.notRead).toBe(0);
    expect(report.tokens.map((t) => t.mint).sort()).toEqual(
      [MINTS.troll, MINTS.unknown, MINTS.mihao, MINTS.xora].sort(),
    );
    // One read of the wallet, the same the payment sheet makes: its balance and each token program's accounts.
    expect(rpc.calls.sort()).toEqual(["getBalance", "getTokenAccountsByOwner", "getTokenAccountsByOwner"]);
  });

  it("names and values a token CoinGecko prices, and opens its page", async () => {
    const { tokens } = await readHeldTokens(request, { rpc: anaRpc(), coingecko: recorded() });
    const mihao = tokens.find((t) => t.mint === MINTS.mihao);
    expect(mihao).toMatchObject({ chain: "Solana", name: "ni hao cat", symbol: "mihao", supported: true });
    expect(mihao?.valueUsd).toBeCloseTo(10_000 * 0.004950286033, 6);
    expect(mihao?.value).toBe("$49.52");
    expect(mihao).not.toHaveProperty("reason");
  });

  it("keeps a token CoinGecko has no price for, unsupported and saying why", async () => {
    const { tokens } = await readHeldTokens(request, { rpc: anaRpc(), coingecko: recorded() });
    const unknown = tokens.find((t) => t.mint === MINTS.unknown);
    expect(unknown).toMatchObject({
      supported: false,
      symbol: "6Mv4…gQX8",
      reason: "No price yet, so no Packs.",
    });
    expect(unknown).not.toHaveProperty("valueUsd");
  });

  it("still prices a token read after hundreds of dust tokens, under the other token program", async () => {
    const rpc: Rpc = async (method, params) => ({
      value:
        method === "getBalance"
          ? 1
          : (params[1] as { programId: string }).programId === TOKEN
            ? Array.from({ length: 250 }, (_, i) => account(`dust${i}`, 5n, 6))
            : [account(MINTS.mihao, 10_000_000_000n, 6)],
    });
    const report = await readHeldTokens(request, { rpc, coingecko: recorded() });
    expect(report.notRead).toBe(0);
    expect(report.tokens.find((t) => t.mint === MINTS.mihao)).toMatchObject({ supported: true });
  });

  it("reads the first 300 tokens of a wallet full of dust and counts the rest", async () => {
    const rpc: Rpc = async (method, params) => ({
      value:
        method === "getBalance"
          ? 1
          : (params[1] as { programId: string }).programId === TOKEN
            ? Array.from({ length: 307 }, (_, i) => account(`dust${i}`, 5n, 6))
            : [],
    });
    const asked: string[] = [];
    const coingecko = {
      markets: async (mints: string[]) => {
        asked.push(...mints);
        return new Map();
      },
      usdcPrice: async () => ({ usd: 1, local: 1 }),
    } as unknown as CoinGecko;
    const report = await readHeldTokens(request, { rpc, coingecko });
    expect(report.tokens).toHaveLength(300);
    expect(report.notRead).toBe(7);
    expect(asked).toHaveLength(300);
  });

  it("answers an empty wallet without asking CoinGecko", async () => {
    const rpc: Rpc = async (method) => ({ value: method === "getBalance" ? 5_000_000_000 : [] });
    const coingecko = {
      markets: async () => {
        throw new Error("asked");
      },
      usdcPrice: async () => {
        throw new Error("asked");
      },
    } as unknown as CoinGecko;
    expect(await readHeldTokens(request, { rpc, coingecko })).toMatchObject({ tokens: [], notRead: 0 });
  });
});
