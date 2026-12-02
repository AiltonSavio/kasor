"use client";

import type { FlagComponent } from "country-flag-icons/react/3x2";
import {
  AE,
  AR,
  AU,
  BD,
  BH,
  BM,
  BR,
  CA,
  CH,
  CL,
  CN,
  CZ,
  DK,
  EU,
  GB,
  GE,
  HK,
  HU,
  ID,
  IL,
  IN,
  JP,
  KR,
  KW,
  LK,
  MM,
  MX,
  MY,
  NG,
  NO,
  NZ,
  PH,
  PK,
  PL,
  RU,
  SA,
  SE,
  SG,
  TH,
  TR,
  TW,
  UA,
  US,
  VN,
  ZA,
} from "country-flag-icons/react/3x2";
import { useState } from "react";
import { FIAT } from "@/lib/localMoney";
import { Dialog } from "./Dialog";

/** Each currency's flag: the country that issues it, the EU's for the euro. */
export const FLAGS: Record<string, FlagComponent> = {
  usd: US,
  aed: AE,
  ars: AR,
  aud: AU,
  bdt: BD,
  bhd: BH,
  bmd: BM,
  brl: BR,
  cad: CA,
  chf: CH,
  clp: CL,
  cny: CN,
  czk: CZ,
  dkk: DK,
  eur: EU,
  gbp: GB,
  gel: GE,
  hkd: HK,
  huf: HU,
  idr: ID,
  ils: IL,
  inr: IN,
  jpy: JP,
  krw: KR,
  kwd: KW,
  lkr: LK,
  mmk: MM,
  mxn: MX,
  myr: MY,
  ngn: NG,
  nok: NO,
  nzd: NZ,
  php: PH,
  pkr: PK,
  pln: PL,
  rub: RU,
  sar: SA,
  sek: SE,
  sgd: SG,
  thb: TH,
  try: TR,
  twd: TW,
  uah: UA,
  vnd: VN,
  zar: ZA,
};

const NAMES = new Intl.DisplayNames(["en"], { type: "currency" });

/** A currency's English name ("Brazilian Real"), or its code when the browser has none. */
export function currencyName(code: string): string {
  return NAMES.of(code.toUpperCase()) ?? code.toUpperCase();
}

/** The currencies whose code or name holds what was typed, in the list's order. */
export function matchCurrencies(query: string): string[] {
  const q = query.trim().toLowerCase();
  return [...FIAT].filter((c) => !q || c.includes(q) || currencyName(c).toLowerCase().includes(q));
}

function Flag({ code }: { code: string }) {
  const Shape = FLAGS[code];
  return (
    <span className="currency-flag" aria-hidden="true">
      {Shape && <Shape />}
    </span>
  );
}

const Chevron = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M6 9l6 6 6-6"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** The currency the values show in: a field with the flag, opening a searchable list in the app's dialog. */
export function CurrencyPicker({
  value,
  onChange,
  labelledBy,
  initiallyOpen = false,
}: {
  value: string;
  onChange: (code: string) => void;
  labelledBy: string;
  /** A fixture screen shows the list open. */
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [query, setQuery] = useState("");
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const shown = matchCurrencies(query);
  return (
    <>
      <button
        type="button"
        className="currency-field"
        aria-haspopup="dialog"
        aria-labelledby={`${labelledBy} currency-now`}
        onClick={() => setOpen(true)}
      >
        <Flag code={value} />
        <span id="currency-now" className="currency-now">
          <span className="currency-code">{value.toUpperCase()}</span>
          <span className="currency-name">{currencyName(value)}</span>
        </span>
        <Chevron />
      </button>
      <Dialog open={open} title="Currency" onClose={close}>
        <div className="currency-body">
          <input
            type="search"
            className="currency-search"
            aria-label="Search currencies"
            placeholder="Search currencies"
            value={query}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="currency-rows">
            {shown.map((c) => (
              <button
                key={c}
                type="button"
                className="currency-row"
                aria-pressed={c === value}
                onClick={() => {
                  onChange(c);
                  close();
                }}
              >
                <Flag code={c} />
                <span className="currency-code">{c.toUpperCase()}</span>
                <span>{currencyName(c)}</span>
                {c === value && (
                  <svg
                    className="currency-check"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M5 12.5l4.5 4.5L19 7.5"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </button>
            ))}
            {!shown.length && <p className="currency-none">No currency matches “{query.trim()}”.</p>}
          </div>
        </div>
      </Dialog>
    </>
  );
}
