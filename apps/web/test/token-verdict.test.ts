import { describe, expect, it } from "vitest";
import { isEstablished, needsSafetyRead, type VerdictInput, verdictFor } from "@/lib/tokenVerdict";

const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const dollars = (usd: number) => `$${usd.toFixed(2)}`;
const MIHAO = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";

const MIHAO_MARKET = {
  symbol: "mihao",
  priceUsd: 0.004950286033,
  reserveUsd: 307_001.27,
};
const MIHAO_SAFETY = {
  trustScore: 88.17,
  mintAuthority: false,
  freezeAuthority: false,
  holders: 50_173,
  top10Pct: 23.87,
  poolUsd: 285_819.78,
  firstPoolAt: Date.parse("2026-10-25T16:43:15Z"),
};

function mihao(over: Partial<VerdictInput> = {}): VerdictInput {
  return {
    mint: MIHAO,
    amount: 10_000n * 10n ** 6n,
    decimals: 6,
    frozen: false,
    market: MIHAO_MARKET,
    safety: MIHAO_SAFETY,
    gapUsd: 12.2,
    now: RECORDED_AT,
    money: dollars,
    ...over,
  };
}

describe("a token's verdict for the gap", () => {
  it("can pay when it is worth the gap with room to spare, in a deep and settled market", () => {
    const v = verdictFor(mihao());
    expect(v.kind).toBe("can-pay");
    expect(v.reason).toBe("Worth $49.50. About $12.20 of it covers the gap.");
    expect(Number(v.spend) / 1e6).toBeCloseTo(2464.7, 0);
  });

  it("can't pay when no market trades it", () => {
    const v = verdictFor(mihao({ market: undefined, safety: undefined }));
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

  it("can't pay when its oldest pool is under three days old, as XORA's was", () => {
    const v = verdictFor(
      mihao({
        mint: "BPNCGPfnMTSArNr6crkfCZCz2VtSq3dJeCtDqLoxpump",
        amount: 5_000_000n * 10n ** 6n,
        market: {
          symbol: "XORA",
          priceUsd: 0.0000106626078,
          reserveUsd: 3751.17,
        },
        safety: { ...MIHAO_SAFETY, top10Pct: 59.62, firstPoolAt: Date.parse("2026-11-30T22:47:15Z") },
      }),
    );
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason: "Its market opened 27 hours ago: too new to trust its price.",
    });
  });

  it("can't pay when its creator can still mint more of it and CoinGecko trusts it under 70", () => {
    const v = verdictFor(mihao({ safety: { ...MIHAO_SAFETY, mintAuthority: true, trustScore: 69 } }));
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason: "Its creator can still mint more of it, which would cut its price.",
    });
  });

  it("can pay despite a mint or freeze authority when CoinGecko trusts it 70 or more, as Wormhole's WETH (79)", () => {
    const at = (safety: Partial<typeof MIHAO_SAFETY>) =>
      verdictFor(mihao({ safety: { ...MIHAO_SAFETY, ...safety } })).kind;
    expect(at({ mintAuthority: true, trustScore: 79.2 })).toBe("can-pay");
    expect(at({ freezeAuthority: true, trustScore: 70 })).toBe("can-pay");
    expect(at({ mintAuthority: true, trustScore: undefined })).toBe("cant-pay");
  });

  it("can't pay when its creator can freeze it in a wallet and CoinGecko trusts it under 70", () => {
    const v = verdictFor(mihao({ safety: { ...MIHAO_SAFETY, freezeAuthority: true, trustScore: 55 } }));
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason: "Its creator can freeze it, so it could be stuck in your wallet.",
    });
  });

  it("can't pay when CoinGecko's trust score for it is under 50, and can at 50", () => {
    const at = (trustScore: number) => verdictFor(mihao({ safety: { ...MIHAO_SAFETY, trustScore } }));
    expect(at(41.6)).toMatchObject({
      kind: "cant-pay",
      reason: "CoinGecko scores its trust 42 of 100: too low to pay with.",
    });
    expect(at(50).kind).toBe("can-pay");
  });

  it("can't pay when under 500 wallets hold it, as XORA's 185 did, and can at 500", () => {
    const at = (holders: number) => verdictFor(mihao({ safety: { ...MIHAO_SAFETY, holders } }));
    expect(at(185)).toMatchObject({
      kind: "cant-pay",
      reason: "Only 185 wallets hold it: too few for a fair price.",
    });
    expect(at(500).kind).toBe("can-pay");
  });

  it("judges without a field CoinGecko leaves out, as the Demo plan may", () => {
    const v = verdictFor(mihao({ safety: { firstPoolAt: MIHAO_SAFETY.firstPoolAt } }));
    expect(v.kind).toBe("can-pay");
  });

  it("measures the seat against its largest pool, not every pool added up", () => {
    const v = verdictFor(
      mihao({
        gapUsd: 6.95,
        market: { ...MIHAO_MARKET, reserveUsd: 5_000_000 },
        safety: { ...MIHAO_SAFETY, poolUsd: 900 },
      }),
    );
    expect(v).toMatchObject({
      kind: "thin-market",
      reason: "Its largest pool holds $900.00. Selling about $7.06 of it would move the price 1.5%.",
    });
  });

  it("can't pay when selling the amount would move its largest pool more than 5%", () => {
    const v = verdictFor(mihao({ gapUsd: 6.95, safety: { ...MIHAO_SAFETY, poolUsd: 200 } }));
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason:
        "Its largest pool holds $200.00. Selling about $7.40 of it would move the price 6.5%: too much to pay with.",
    });
  });

  it("can't pay when no pool for it is listed, so its age is not known", () => {
    const v = verdictFor(mihao({ safety: { ...MIHAO_SAFETY, firstPoolAt: undefined } }));
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason: "No pool for it is listed, so its age is not known.",
    });
  });

  it("can't pay when ten wallets hold more than 80% of it, and can at 80%", () => {
    const at = (top10Pct: number) => verdictFor(mihao({ safety: { ...MIHAO_SAFETY, top10Pct } }));
    expect(at(85.4)).toMatchObject({
      kind: "cant-pay",
      reason: "Ten wallets hold 85% of it, so its price is easy to move.",
    });
    expect(at(80).kind).toBe("can-pay");
  });

  it("can't pay, for now, when its safety flags could not be read", () => {
    const v = verdictFor(mihao({ safety: "unread" }));
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason: "Its safety checks could not be read. Try again shortly.",
    });
  });

  it("can't pay when it was not among the tokens whose checks were read", () => {
    const v = verdictFor(mihao({ safety: "skipped" }));
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason: "Not checked: only your 25 most valuable tokens are checked at once.",
    });
  });

  it("can't pay when its checks were never read: they decide, so leaving them out refuses", () => {
    expect(verdictFor(mihao({ safety: undefined })).kind).toBe("cant-pay");
  });

  it("asks for safety checks only for a token every other rule lets through, and never for SOL", () => {
    expect(needsSafetyRead(mihao())).toBe(true);
    expect(needsSafetyRead(mihao({ frozen: true }))).toBe(false);
    expect(needsSafetyRead(mihao({ market: undefined }))).toBe(false);
    expect(needsSafetyRead(mihao({ amount: 2_000n * 10n ** 6n }))).toBe(false);
    expect(needsSafetyRead(mihao({ mint: "So11111111111111111111111111111111111111112" }))).toBe(false);
  });

  it("is a thin market when selling the gap would move the price more than 1%", () => {
    const v = verdictFor(mihao({ gapUsd: 40, safety: { ...MIHAO_SAFETY, poolUsd: 3751.17 } }));
    expect(v.kind).toBe("thin-market");
    expect(v.reason).toBe(
      "Its largest pool holds $3751.17. Selling about $40.84 of it would move the price 2.1%.",
    );
  });

  it("can pay at 1% of slip or less: $12.20 needs $2,416 in its largest pool", () => {
    const at = (poolUsd: number) => verdictFor(mihao({ safety: { ...MIHAO_SAFETY, poolUsd } })).kind;
    expect(at(2_500)).toBe("can-pay");
    expect(at(2_400)).toBe("thin-market");
  });

  it("skips the safety rules for SOL, whose pools and holders say nothing about it", () => {
    const v = verdictFor(
      mihao({
        mint: "So11111111111111111111111111111111111111112",
        amount: 400_000_000n,
        decimals: 9,
        market: {
          symbol: "SOL",
          priceUsd: 72.1905857312,
          reserveUsd: 16_104_186_431,
        },
        safety: undefined,
      }),
    );
    expect(v).toMatchObject({ kind: "can-pay", reason: "Worth $28.88. About $12.20 of it covers the gap." });
    expect(isEstablished("So11111111111111111111111111111111111111112")).toBe(true);
    expect(isEstablished(MIHAO)).toBe(false);
  });

  it("can't pay when CoinGecko prices it but publishes no safety checks for it", () => {
    const v = verdictFor(mihao({ safety: "missing" }));
    expect(v).toMatchObject({ kind: "cant-pay", reason: "No safety checks are published for it." });
  });
});
