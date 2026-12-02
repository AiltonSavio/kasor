import { describe, expect, it } from "vitest";
import { isEstablished, needsSafetyRead, type VerdictInput, verdictFor } from "@/lib/tokenVerdict";

// Numbers from ticket 110's recordings (2026-12-02 02:4x UTC): mihao at $0.00495, $307k of liquidity, its oldest pool opened
// 2026-10-25; XORA at $0.0000107, $3.75k of liquidity, its oldest pool opened 2026-11-30 22:47.
const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const dollars = (usd: number) => `$${usd.toFixed(2)}`;
const MIHAO = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";

const MIHAO_MARKET = {
  symbol: "mihao",
  priceUsd: 0.004950286033,
  reserveUsd: 307_001.27,
};
const MIHAO_SAFETY = { honeypot: false, top10Pct: 23.87, firstPoolAt: Date.parse("2026-10-25T16:43:15Z") };

function mihao(over: Partial<VerdictInput> = {}): VerdictInput {
  return {
    mint: MIHAO,
    amount: 10_000n * 10n ** 6n, // 10,000 mihao: about $49.50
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
    // $12.20 at $0.004950286 is 2,464.5 mihao, and $12.20 moves a $307k market about 0.008%
    expect(Number(v.spend) / 1e6).toBeCloseTo(2464.7, 0);
  });

  it("can't pay when no market trades it", () => {
    const v = verdictFor(mihao({ market: undefined, safety: undefined }));
    expect(v).toMatchObject({ kind: "cant-pay", reason: "No market trades it.", valueUsd: 0 });
  });

  it("can't pay when it is worth less than the gap and the swap's costs", () => {
    // 2,000 mihao is $9.90: under $12.20 plus 3% ($12.57)
    const v = verdictFor(mihao({ amount: 2_000n * 10n ** 6n }));
    expect(v.kind).toBe("cant-pay");
    expect(v.reason).toBe("Worth $9.90. Covering the gap takes about $12.57.");
  });

  it("can't pay when it is worth the gap but not the room the swap needs", () => {
    // 2,500 mihao is $12.38: over $12.20, under $12.57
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
    // 5,000,000 XORA is $53.31; its oldest pool opened 2026-11-30 22:47, 27.9 hours before the recording
    const v = verdictFor(
      mihao({
        mint: "BPNCGPfnMTSArNr6crkfCZCz2VtSq3dJeCtDqLoxpump",
        amount: 5_000_000n * 10n ** 6n,
        market: {
          symbol: "XORA",
          priceUsd: 0.0000106626078,
          reserveUsd: 3751.17,
        },
        safety: { honeypot: false, top10Pct: 59.62, firstPoolAt: Date.parse("2026-11-30T22:47:15Z") },
      }),
    );
    expect(v).toMatchObject({
      kind: "cant-pay",
      reason: "Its market opened 27 hours ago: too new to trust its price.",
    });
  });

  it("can't pay when it is flagged as one that can be bought but not sold", () => {
    const v = verdictFor(mihao({ safety: { ...MIHAO_SAFETY, honeypot: true } }));
    expect(v).toMatchObject({ kind: "cant-pay", reason: "It can be bought but not sold." });
  });

  it("can't pay when no pool for it is listed, so its age is not known", () => {
    const v = verdictFor(mihao({ safety: { honeypot: false, top10Pct: 23.87 } }));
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
    // $40 against $3,751 of liquidity: 40 / (1,875.59 + 40) = 2.09%
    const v = verdictFor(mihao({ gapUsd: 40, market: { ...MIHAO_MARKET, reserveUsd: 3751.17 } }));
    expect(v.kind).toBe("thin-market");
    expect(v.reason).toBe("Its market holds $3751.17. Selling about $40.84 of it would move the price 2.1%.");
  });

  it("can pay at 1% of slip or less: $12.20 needs $2,416 of liquidity", () => {
    const at = (reserveUsd: number) => verdictFor(mihao({ market: { ...MIHAO_MARKET, reserveUsd } })).kind;
    expect(at(2_500)).toBe("can-pay");
    expect(at(2_400)).toBe("thin-market");
  });

  it("skips the safety rules for SOL, whose pools and holders say nothing about it", () => {
    // Recorded: SOL's top pool was a MONERO / SOL pool opened 2026-12-01 20:41, and ten wallets hold 60% of SOL
    const v = verdictFor(
      mihao({
        mint: "So11111111111111111111111111111111111111112",
        amount: 400_000_000n, // 0.4 SOL: $28.88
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
