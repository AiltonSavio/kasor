/**
 * The fiat currencies CoinGecko prices USDC in (`/simple/supported_vs_currencies`, read 2026-12-02), less its crypto, metals,
 * the defunct bolívar and the IMF's drawing right.
 */
export const FIAT: ReadonlySet<string> = new Set(
  (
    "usd aed ars aud bdt bhd bmd brl cad chf clp cny czk dkk eur gbp gel hkd huf idr ils inr jpy krw kwd lkr mmk mxn myr " +
    "ngn nok nzd php pkr pln rub sar sek sgd thb try twd uah vnd zar"
  ).split(" "),
);

/** A currency code the Player asked for, lower-cased, when CoinGecko prices USDC in it. */
export function fiatCode(code: string | null | undefined): string | undefined {
  const c = code?.trim().toLowerCase();
  return c && FIAT.has(c) ? c : undefined;
}

/** USDC base units still needed: what is due less what the wallet holds, never below nothing. */
export function shortOf(due: bigint, usdcHeld: bigint): bigint {
  return due > usdcHeld ? due - usdcHeld : 0n;
}

/**
 * Dollars shown in the Player's currency, converted at USDC's price in it (a gap is paid in USDC, so USDC's price is the
 * rate that matters): `usd × usdcLocal / usdcUsd`, with the currency's own decimals. In dollars the amount is USDC at face
 * value, as every other screen shows it: 12.20 USDC is "$12.20", not its $12.19 market price.
 */
export function localMoney(input: {
  currency: string;
  locale: string;
  usdcUsd: number;
  usdcLocal: number;
}): (usd: number) => string {
  const format = new Intl.NumberFormat(input.locale, {
    style: "currency",
    currency: input.currency.toUpperCase(),
  });
  const rate = (input.currency === "usd" ? 1 : input.usdcLocal) / input.usdcUsd;
  return (usd) => format.format(usd * rate);
}

/** The euro area's members, which share one currency. */
const EURO = "AT BE HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES".split(" ");

/** The currency of each place whose currency CoinGecko prices USDC in, by its region code; the euro area is added below. */
const REGION_CURRENCY: Record<string, string> = {
  US: "usd",
  AE: "aed",
  AR: "ars",
  AU: "aud",
  BD: "bdt",
  BH: "bhd",
  BM: "bmd",
  BR: "brl",
  CA: "cad",
  CH: "chf",
  CL: "clp",
  CN: "cny",
  CZ: "czk",
  DK: "dkk",
  GB: "gbp",
  GE: "gel",
  HK: "hkd",
  HU: "huf",
  ID: "idr",
  IL: "ils",
  IN: "inr",
  JP: "jpy",
  KR: "krw",
  KW: "kwd",
  LK: "lkr",
  MM: "mmk",
  MX: "mxn",
  MY: "myr",
  NG: "ngn",
  NO: "nok",
  NZ: "nzd",
  PH: "php",
  PK: "pkr",
  PL: "pln",
  RU: "rub",
  SA: "sar",
  SE: "sek",
  SG: "sgd",
  TH: "thb",
  TR: "try",
  TW: "twd",
  UA: "uah",
  VN: "vnd",
  ZA: "zar",
  ...Object.fromEntries(EURO.map((region) => [region, "eur"])),
};

/**
 * The currency a browser language points to ("pt-BR": reais), by its region, or the region its language is most used in
 * ("fr": France); dollars when the place's currency is not one CoinGecko prices, or there is no place.
 */
export function playerCurrency(locale: string): string {
  try {
    const region = new Intl.Locale(locale).maximize().region;
    return (region && REGION_CURRENCY[region]) || "usd";
  } catch {
    return "usd";
  }
}
