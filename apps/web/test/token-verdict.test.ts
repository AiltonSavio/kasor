import { describe, expect, it } from "vitest";
import {
  type DepositTokenInput,
  depositTokenVerdict,
  isEstablished,
  type VerdictInput,
  verdictFor,
} from "@/lib/tokenVerdict";

const dollars = (usd: number) => `$${usd.toFixed(2)}`;
const MIHAO = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";

const MIHAO_MARKET = {
  symbol: "mihao",
  priceUsd: 0.004950286033,
  reserveUsd: 307_001.27,
  topPoolUsd: 285_819.78,
};

function mihao(over: Partial<VerdictInput> = {}): VerdictInput {
  return {
    mint: MIHAO,
    amount: 10_000n * 10n ** 6n,
    decimals: 6,
    frozen: false,
    market: MIHAO_MARKET,
    gapUsd: 12.2,
    money: dollars,
    ...over,
  };
}

describe("a token's verdict for the gap", () => {
  it("can pay when it is worth the gap with room to spare and its pool is deep", () => {
    const v = verdictFor(mihao());
    expect(v.kind).toBe("can-pay");
    expect(v.reason).toBe("Worth $49.50. About $12.20 of it covers the gap.");
    expect(Number(v.spend) / 1e6).toBeCloseTo(2464.7, 0);
  });

  it("can't pay when no market trades it", () => {
    const v = verdictFor(mihao({ market: undefined }));
    expect(v).toMatchObject({ kind: "cant-pay", reason: "No market trades it.", valueUsd: 0 });
  });

  it("can't pay when it is worth less than the gap and the swap's costs", () => {
    const v = verdictFor(mihao({ amount: 2_000n * 10n ** 6n }));
    expect(v.kind).toBe("cant-pay");
    expect(v.reason).toBe("Worth $9.90. Covering the gap takes about $12.57.");
  });

  it("can't pay when it is worth the gap but not the room the swap needs", () => {
    expect(verdictFor(mihao({ amount: 2_500n * 10n ** 6n })).kind).toBe("cant-pay");
  });

  it("can't pay when the Player's account for it is frozen", () => {
    const v = verdictFor(mihao({ frozen: true }));
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason: "It is frozen in your wallet, so it can't be sold.",
    });
  });

  it("measures against the larger of CoinGecko's two figures: BRS's top pool held $608 while its market held $7,678", () => {
    const brs = (topPoolUsd: number | undefined, reserveUsd: number) =>
      verdictFor(
        mihao({
          gapUsd: 25,
          amount: 6_000n * 10n ** 6n,
          market: { ...MIHAO_MARKET, reserveUsd, topPoolUsd },
        }),
      );
    expect(brs(608, 7_678).kind).toBe("can-pay");
    expect(brs(6_270, 3_751).kind).toBe("can-pay");
    expect(brs(undefined, 7_678).kind).toBe("can-pay");
  });

  it("is a thin market when selling the gap would move the price more than 1%", () => {
    const v = verdictFor(
      mihao({ gapUsd: 40, market: { ...MIHAO_MARKET, reserveUsd: 3751.17, topPoolUsd: 900 } }),
    );
    expect(v.kind).toBe("thin-market");
    expect(v.reason).toBe("Its market holds $3751.17. Selling about $40.84 of it would move the price 2.1%.");
  });

  it("can't pay when selling the amount would move its market more than 5%", () => {
    const v = verdictFor(
      mihao({ gapUsd: 6.95, market: { ...MIHAO_MARKET, reserveUsd: 150, topPoolUsd: 200 } }),
    );
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason:
        "Its market holds $200.00. Selling about $7.40 of it would move the price 6.5%: too much to pay with.",
    });
  });

  it("can pay at 1% of slip or less: $12.20 needs $2,416 in its market", () => {
    const at = (depth: number) =>
      verdictFor(mihao({ market: { ...MIHAO_MARKET, reserveUsd: depth, topPoolUsd: depth } })).kind;
    expect(at(2_500)).toBe("can-pay");
    expect(at(2_400)).toBe("thin-market");
  });

  it("never measures SOL against its top pool: a new pool claiming billions pairs with it every hour", () => {
    const sol = (gapUsd: number) =>
      verdictFor(
        mihao({
          mint: "So11111111111111111111111111111111111111112",
          amount: 400_000_000n,
          decimals: 9,
          market: { symbol: "SOL", priceUsd: 72.1905857312, reserveUsd: 300, topPoolUsd: 16_104_186_431 },
          gapUsd,
        }),
      );
    expect(sol(12.2).reason).toBe(
      "Its market holds $300.00. Selling about $13.12 of it would move the price 7.5%: too much to pay with.",
    );
  });
});

// Swapping USDC into a token is entering it, so what its holders and its creator can do still decides.
describe("whether USDC can be swapped into a token", () => {
  const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
  const SAFETY = {
    trustScore: 88.17,
    mintAuthority: false,
    freezeAuthority: false,
    holders: 50_173,
    top10Pct: 23.87,
    firstPoolAt: Date.parse("2026-10-25T16:43:15Z"),
  };
  const into = (over: Partial<DepositTokenInput> = {}) =>
    depositTokenVerdict({
      mint: MIHAO,
      market: MIHAO_MARKET,
      safety: SAFETY,
      usd: 31,
      now: RECORDED_AT,
      money: dollars,
      ...over,
    });
  const checks = (safety: Partial<typeof SAFETY>) => into({ safety: { ...SAFETY, ...safety } });

  it("can when its market is deep and settled", () => {
    expect(into()).toEqual({ kind: "can-pay", reason: "Worth $31.00 at CoinGecko's price." });
  });

  it("can't when its oldest pool is under three days old, as XORA's was", () => {
    expect(checks({ firstPoolAt: Date.parse("2026-11-30T22:47:15Z") })).toEqual({
      kind: "cant-pay",
      reason: "Its market opened 27 hours ago: too new to trust its price.",
    });
  });

  it("can't when no pool for it is listed, so its age is not known", () => {
    expect(into({ safety: { ...SAFETY, firstPoolAt: undefined } }).reason).toBe(
      "No pool for it is listed, so its age is not known.",
    );
  });

  it("can't when ten wallets hold more than 80% of it, and can at 80%", () => {
    expect(checks({ top10Pct: 85.4 })).toEqual({
      kind: "cant-pay",
      reason: "Ten wallets hold 85% of it, so its price is easy to move.",
    });
    expect(checks({ top10Pct: 80 }).kind).toBe("can-pay");
  });

  it("can't when its creator can still mint more of it or freeze it and CoinGecko trusts it under 70", () => {
    expect(checks({ mintAuthority: true, trustScore: 69 }).reason).toBe(
      "Its creator can still mint more of it, which would cut its price.",
    );
    expect(checks({ freezeAuthority: true, trustScore: 55 }).reason).toBe(
      "Its creator can freeze it, so it could be stuck in your wallet.",
    );
    expect(into({ safety: { ...SAFETY, mintAuthority: true, trustScore: undefined } }).kind).toBe("cant-pay");
  });

  it("can despite a mint or freeze authority when CoinGecko trusts it 70 or more, as Wormhole's WETH (79)", () => {
    expect(checks({ mintAuthority: true, trustScore: 79.2 }).kind).toBe("can-pay");
    expect(checks({ freezeAuthority: true, trustScore: 70 }).kind).toBe("can-pay");
  });

  it("can't when CoinGecko's trust score for it is under 50, and can at 50", () => {
    expect(checks({ trustScore: 41.6 }).reason).toBe(
      "CoinGecko scores its trust 42 of 100: too low to pay with.",
    );
    expect(checks({ trustScore: 50 }).kind).toBe("can-pay");
  });

  it("can't when under 500 wallets hold it, as XORA's 185 did, and can at 500", () => {
    expect(checks({ holders: 185 }).reason).toBe("Only 185 wallets hold it: too few for a fair price.");
    expect(checks({ holders: 500 }).kind).toBe("can-pay");
  });

  it("judges without a field CoinGecko leaves out, as the Demo plan may", () => {
    expect(into({ safety: { firstPoolAt: SAFETY.firstPoolAt } }).kind).toBe("can-pay");
  });

  it("can't when its checks could not be read, were never read or are not published", () => {
    const unread = "Its safety checks could not be read. Try again shortly.";
    expect(into({ safety: "unread" }).reason).toBe(unread);
    expect(into({ safety: undefined }).reason).toBe(unread);
    expect(into({ safety: "missing" }).reason).toBe("No safety checks are published for it.");
  });

  it("skips those checks for SOL, whose pools and holders say nothing about it", () => {
    const SOL = "So11111111111111111111111111111111111111112";
    const market = { symbol: "SOL", priceUsd: 72.1905857312, reserveUsd: 16_104_186_431 };
    expect(into({ mint: SOL, market, safety: undefined }).kind).toBe("can-pay");
    expect(isEstablished(SOL)).toBe(true);
    expect(isEstablished(MIHAO)).toBe(false);
  });
});
