export const FIAT: ReadonlySet<string> = new Set(
  (
    "usd aed ars aud bdt bhd bmd brl cad chf clp cny czk dkk eur gbp gel hkd huf idr ils inr jpy krw kwd lkr mmk mxn myr " +
    "ngn nok nzd php pkr pln rub sar sek sgd thb try twd uah vnd zar"
  ).split(" "),
);

export function fiatCode(code: string | null | undefined): string | undefined {
  const c = code?.trim().toLowerCase();
  return c && FIAT.has(c) ? c : undefined;
}

export function shortOf(due: bigint, usdcHeld: bigint): bigint {
  return due > usdcHeld ? due - usdcHeld : 0n;
}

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

const EURO = "AT BE HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES".split(" ");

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

export function playerCurrency(locale: string): string {
  try {
    const region = new Intl.Locale(locale).maximize().region;
    return (region && REGION_CURRENCY[region]) || "usd";
  } catch {
    return "usd";
  }
}
