import { describe, expect, it } from "vitest";
import { fiatCode, localMoney, playerCurrency, shortOf } from "@/lib/localMoney";
import recorded from "./fixtures/coingecko/keyless-simple-price.json";

// CoinGecko's recorded USDC prices (2026-12-02): $0.999575, R$5.59, €0.920938, ¥160.68 per USDC.
const usdc = recorded.body["usd-coin"];

describe("the gap", () => {
  it("is what is due less the USDC held, never below nothing", () => {
    // Ana owes 20.20 USDC and holds 8: she is 12.20 short
    expect(shortOf(20_200_000n, 8_000_000n)).toBe(12_200_000n);
    expect(shortOf(20_200_000n, 25_000_000n)).toBe(0n);
  });
});

describe("money in the Player's own currency", () => {
  it("turns dollars into reais at USDC's recorded price: Ana's 12.20 USDC gap is R$ 68,20", () => {
    const brl = localMoney({ currency: "brl", locale: "pt-BR", usdcUsd: usdc.usd, usdcLocal: usdc.brl });
    // 12.20 USDC is $12.1948; at R$5.59 per USDC that is R$68.198
    expect(brl(12.2 * usdc.usd)).toBe("R$ 68,20");
  });

  it("uses the currency's own decimals: yen has none", () => {
    const jpy = localMoney({ currency: "jpy", locale: "en-US", usdcUsd: usdc.usd, usdcLocal: usdc.jpy });
    expect(jpy(12.2 * usdc.usd)).toBe("¥1,960");
  });

  it("shows dollars as USDC at face value, so 12.20 USDC short reads $12.20 as the Rip button does", () => {
    const usd = localMoney({ currency: "usd", locale: "en-US", usdcUsd: usdc.usd, usdcLocal: usdc.usd });
    // 12.20 USDC is $12.1948 at USDC's recorded $0.999575
    expect(usd(12.2 * usdc.usd)).toBe("$12.20");
  });

  it("accepts only fiat codes CoinGecko prices in, in lower case", () => {
    expect(fiatCode("BRL")).toBe("brl");
    expect(fiatCode("eur")).toBe("eur");
    expect(fiatCode("btc")).toBeUndefined();
    expect(fiatCode("xyz")).toBeUndefined();
    expect(fiatCode(null)).toBeUndefined();
  });
});

describe("playerCurrency: the currency a Player's browser language points to", () => {
  it.each([
    ["pt-BR", "brl"],
    ["en-US", "usd"],
    ["de-DE", "eur"],
    ["fr", "eur"],
    ["en", "usd"],
    ["id-ID", "idr"],
    ["en-PH", "php"],
    ["ja", "jpy"],
  ])("%s pays in %s", (locale, currency) => {
    expect(playerCurrency(locale)).toBe(currency);
  });

  it.each([["es-VE"], ["zz"], [""], ["not a locale!"]])(
    "falls back to dollars for %j, a place CoinGecko has no price in or no place at all",
    (locale) => {
      expect(playerCurrency(locale)).toBe("usd");
    },
  );
});
