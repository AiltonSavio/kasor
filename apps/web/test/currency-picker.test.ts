import { expect, it } from "vitest";
import { currencyName, FLAGS, matchCurrencies } from "../src/components/CurrencyPicker";
import { FIAT } from "../src/lib/localMoney";

it("has a flag and an English name for every currency the preview offers", () => {
  for (const code of FIAT) {
    expect(FLAGS[code], `${code} needs a flag in CurrencyPicker's FLAGS`).toBeDefined();
    expect(currencyName(code)).not.toBe(code.toUpperCase());
  }
});

it("finds a currency by its code or by its name", () => {
  expect(matchCurrencies("BRL")).toEqual(["brl"]);
  expect(matchCurrencies("real")).toContain("brl");
  expect(matchCurrencies("euro")).toEqual(["eur"]);
  expect(matchCurrencies("")).toHaveLength(FIAT.size);
  expect(matchCurrencies("zzz")).toEqual([]);
});
