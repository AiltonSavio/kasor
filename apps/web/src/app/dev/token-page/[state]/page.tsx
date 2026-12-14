"use client";

import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { MintStore } from "@/components/tokens/MintStore";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { answerFetch, homeFixtureAnswer } from "@/lib/homeFixture";
import type { Pack } from "@/lib/packs";
import homePacks from "../../../../../test/fixtures/home/packs.json";

/** Ana opens a token's page the server refuses, narrows its Packs to a filter none matches, or sees its logo's colour. */
const MINT = "6fDFCq5NNN34ResinV9wHzWPSTnCpDzv5CfduNmZLd3g";
const MOONFROG = { mint: MINT, name: "Moonfrog", symbol: "FROG" };
const IDENTITY = { network: "mainnet", ...MOONFROG, decimals: 6 };
/** A token found by search, whose page takes its accent from its logo (or keeps gold when the logo has no colour). */
const withLogo = (logo: string) => ({
  status: 200,
  json: { ...IDENTITY, image: `/dev/token-logos/${logo}.png` },
});
const FIXTURES: Record<string, { status: number; json: object; filter?: { chip: string; price: string } }> = {
  "logo-orange": withLogo("orange"),
  "logo-blue": withLogo("blue"),
  "logo-black": withLogo("black"),
  "logo-white": withLogo("white"),
  "no-price": {
    status: 503,
    json: {
      code: "NO_PRICE",
      error:
        "CoinGecko has no price for this token right now: nothing has traded it lately. Packs open only on tokens with a price. Try again later.",
      token: MOONFROG,
    },
  },
  unknown: {
    status: 404,
    json: {
      code: "UNKNOWN_TOKEN",
      error:
        "CoinGecko lists no Solana token at this address. Check you copied the token's mint, not a wallet or a pool.",
    },
  },
  "empty-filter": {
    status: 200,
    json: IDENTITY,
    filter: { chip: "Riftbound", price: "$2,500" },
  },
};

const packs = (homePacks as { packs: Pack[] }).packs;

/** Presses the chip, opens the price menu and presses the price, as Ana would: one step a call, true once done. */
function pressFilter(chip: string, price: string): boolean {
  const button = (words: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(".tk-filters button")].find(
      (b) => b.textContent?.trim() === words,
    );
  const chipButton = button(chip);
  const menu = document.querySelector<HTMLButtonElement>('.tk-filters [aria-label="Filter by price"]');
  if (!chipButton || !menu) return false;
  if (chipButton.getAttribute("aria-pressed") !== "true") chipButton.click();
  else if (menu.getAttribute("aria-expanded") !== "true") menu.click();
  else {
    button(price)?.click();
    return true;
  }
  return false;
}

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const fixture = FIXTURES[use(params).state];
  if (!fixture) notFound();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const stop = answerFetch((url, body) => {
      const { pathname } = new URL(url, "http://fixture");
      if (pathname === `/api/tokens/${MINT}`) return { status: fixture.status, json: fixture.json };
      if (pathname === "/api/checkout/pages") return { status: 404, json: {} };
      if (pathname === `/api/tokens/${MINT}/packs`) {
        return {
          json: {
            token: IDENTITY,
            checkedAt: Date.now(),
            swapsLive: false,
            packs: [],
            attribution: ATTRIBUTION,
          },
        };
      }
      return homeFixtureAnswer(url, { packs, contents: {}, markets: { state: "none" } }, body);
    });
    setReady(true);
    return stop;
  }, [fixture]);
  useEffect(() => {
    const { filter } = fixture;
    if (!ready || !filter) return;
    // Ten seconds at most: a fixture whose buttons never appear stays as drawn, for the check to fail on.
    const until = Date.now() + 10_000;
    const timer = setInterval(() => {
      if (pressFilter(filter.chip, filter.price) || Date.now() > until) clearInterval(timer);
    }, 50);
    return () => clearInterval(timer);
  }, [ready, fixture]);
  return ready ? <MintStore mint={MINT} /> : null;
}
