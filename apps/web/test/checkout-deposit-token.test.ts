import { describe, expect, it } from "vitest";
import { createCoinGecko } from "@/server/coingecko";
import { readDepositQuote } from "@/server/depositQuote";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

// Ben's app takes deposits in a token, not USDC. Ana's Card sold for 31 USDC; the window shows it in Ben's token at
// CoinGecko's on-chain price, and judges that token's market before it would swap her USDC into it.
const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const USDC_31 = 31_000_000n;

async function quote(mint: string, usdc = USDC_31, refusals: Parameters<typeof coinGeckoFake>[0] = {}) {
  const fake = coinGeckoFake(refusals);
  const coingecko = createCoinGecko({
    keys: { demo: "demo-key-111" },
    fetch: fake.fetch,
    now: () => RECORDED_AT,
  });
  return { quote: await readDepositQuote({ mint, usdc }, { coingecko, now: () => RECORDED_AT }), fake };
}

describe("the buyback in the app's deposit token", () => {
  it("gives 31 USDC as 0.4292 SOL at the recorded prices (USDC $0.999575, SOL $72.19), with no safety read for SOL", async () => {
    const { quote: q, fake } = await quote(MINTS.sol);
    expect(q).toMatchObject({
      mint: MINTS.sol,
      symbol: "SOL",
      decimals: 9,
      value: "$31.00",
      verdict: "can-pay",
    });
    expect(Number(q.amount) / 1e9).toBeCloseTo((31 * 0.999575) / 72.1905857312, 6);
    expect(q.image).toBe("https://coin-images.coingecko.com/coins/images/21629/large/solana.jpg?1696520989");
    expect(fake.asked.filter((u) => /\/(info|pools\?page=1)$/.test(u))).toEqual([]);
  });

  it("reads mihao's safety checks, finds them fine and its $307,132 market deep enough for $31", async () => {
    const { quote: q, fake } = await quote(MINTS.mihao);
    expect(q).toMatchObject({ symbol: "mihao", decimals: 6, verdict: "can-pay" });
    expect(Number(q.amount) / 1e6).toBeCloseTo((31 * 0.999575) / 0.004950286033, 0);
    expect(fake.asked.some((u) => u.endsWith(`/tokens/${MINTS.mihao}/info`))).toBe(true);
  });

  it("calls mihao a thin market for 2,000 USDC: buying it would move its price 1.3%", async () => {
    const { quote: q } = await quote(MINTS.mihao, 2_000_000_000n);
    expect(q.verdict).toBe("thin-market");
    expect(q.reason).toBe("Its market holds $307,131.80. Buying $2,000.00 of it would move the price 1.3%.");
  });

  it("credits the price to CoinGecko with its link", async () => {
    const { quote: q } = await quote(MINTS.sol);
    expect(q.attribution).toEqual({
      text: "Powered by CoinGecko API",
      url: "https://www.coingecko.com/en/api?utm_source=kasor&utm_medium=referral",
    });
  });
});

describe("a deposit token the window refuses to swap into", () => {
  it("refuses XORA, whose market opened 27 hours before the recording", async () => {
    const { quote: q } = await quote(MINTS.xora);
    expect(q).toMatchObject({
      symbol: "XORA",
      verdict: "cant-pay",
      reason: "Its market opened 27 hours ago: too new to trust its price.",
    });
  });

  it("refuses mihao for 10,000 USDC: buying it would move its price 6.1%, past the 5% a swap may move it", async () => {
    const { quote: q } = await quote(MINTS.mihao, 10_000_000_000n);
    expect(q.verdict).toBe("cant-pay");
    expect(q.reason).toBe("Its market holds $307,131.80. Buying $10,000.00 of it would move the price 6.1%.");
  });

  it("refuses a token no market trades, and gives no amount in it", async () => {
    const { quote: q } = await quote(MINTS.unknown);
    expect(q).toMatchObject({ verdict: "cant-pay", reason: "No market trades it.", amount: "0" });
  });

  it("refuses when the safety checks cannot be read, rather than swapping unchecked", async () => {
    const fake = coinGeckoFake();
    const coingecko = createCoinGecko({
      keys: { demo: "demo-key-111" },
      fetch: fake.fetch,
      now: () => RECORDED_AT,
    });
    const unreadable = { ...coingecko, safety: () => Promise.reject(new Error("down")) };
    const q = await readDepositQuote(
      { mint: MINTS.mihao, usdc: USDC_31 },
      { coingecko: unreadable, now: () => RECORDED_AT },
    );
    expect(q).toMatchObject({
      verdict: "cant-pay",
      reason: "Its safety checks could not be read. Try again shortly.",
    });
  });

  it("throws CoinGecko's unavailability when its prices cannot be read at all", async () => {
    await expect(quote(MINTS.sol, USDC_31, { demo: "down" })).rejects.toThrow("CoinGecko could not be read");
  });
});
