import type { CheckoutScreen } from "@/components/checkout/CheckoutView";
import { offeredPacks } from "@/lib/checkout/offer";
import type { CheckoutCard, CheckoutTheme, DepositQuote } from "@/lib/checkout/session";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { Pack } from "@/lib/packs";
import type { SheetState } from "@/lib/tokenPay";
import homePacks from "../../../../test/fixtures/home/packs.json";
import { STATES as TOKEN_SHEET } from "../../../../test/fixtures/token-pay";

const PERPS: { name: string; theme: CheckoutTheme } = {
  name: "Ben's Perps",
  theme: { accent: "#7c5cff", background: "#0b0b12", text: "#f4f4f8" },
};
const CASINO: { name: string; theme: CheckoutTheme } = {
  name: "Carla's Casino",
  theme: { accent: "#0f7b4d", background: "#f6f1e7", text: "#1d1a14" },
};

const PACKS = offeredPacks(
  ["pokemon_25", "pokemon_50", "onepiece_50", "eionepiece_100", "eiriftbound_50"],
  homePacks.packs as Pack[],
);
const CARD: CheckoutCard = {
  address: "BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR",
  name: "Glimmer Otter PSA 9",
  imageUrl: "/slab-glimmer-otter.webp",
};
const FACTS = [
  { label: "Year", value: "2026" },
  { label: "Condition", value: "PSA 9" },
] as const;
const WALLET = { name: "Phantom", balance: 120_000_000n, adding: false };
const SHORT = { ...WALLET, balance: 12_800_000n };

/** Ben's Perps takes SOL: the $31 sale at the recorded prices (USDC $0.999575, SOL $72.19) is about 0.4292 SOL. */
const IN_SOL: DepositQuote = {
  mint: "So11111111111111111111111111111111111111112",
  symbol: "SOL",
  decimals: 9,
  amount: "429242153",
  value: "$31.00",
  verdict: "can-pay",
  reason: "Worth $31.00 at CoinGecko's price.",
  attribution: ATTRIBUTION,
};
/** An app taking XORA, whose market opened 27 hours before the recording: the window does not swap into it. */
const IN_XORA: DepositQuote = {
  ...IN_SOL,
  mint: "BPNCGPfnMTSArNr6crkfCZCz2VtSq3dJeCtDqLoxpump",
  symbol: "XORA",
  decimals: 6,
  amount: "2906232624000",
  verdict: "cant-pay",
  reason: "Its market opened 27 hours ago: too new to trust its price.",
};
const SOLD = { kind: "sold", card: CARD, amount: 31_000_000n } as const;

export type CheckoutFixture = {
  app: typeof PERPS | undefined;
  screen: CheckoutScreen;
  /** The network the screen stands for: mainnet pays with a token and swaps into the app's. */
  network?: "devnet" | "mainnet";
  /** The token sheet, open over the window. */
  sheet?: SheetState;
};

/** Each state of the checkout window, as the fixture pages and ui-baseline show them. */
export const CHECKOUT_FIXTURES: Record<string, CheckoutFixture> = {
  loading: { app: undefined, screen: { kind: "loading" } },
  failed: { app: undefined, screen: { kind: "failed", message: "No app is registered with this id." } },
  "packs-connect": { app: PERPS, screen: { kind: "packs", packs: PACKS, wallet: undefined } },
  packs: { app: PERPS, screen: { kind: "packs", packs: PACKS, wallet: WALLET } },
  "packs-short": {
    app: PERPS,
    screen: { kind: "packs", packs: PACKS, wallet: { ...WALLET, balance: 30_000_000n } },
  },
  "packs-error": {
    app: PERPS,
    screen: {
      kind: "packs",
      packs: PACKS,
      wallet: WALLET,
      error: "Nothing was paid. Your pack was not bought.",
    },
  },
  waiting: { app: PERPS, screen: { kind: "waiting", card: CARD } },
  opening: {
    app: PERPS,
    screen: { kind: "opening", message: "Your pack is still opening. Your Card shows here once it lands." },
  },
  reveal: { app: PERPS, screen: { kind: "reveal", card: CARD, buyback: 31_000_000n, alwaysSell: false } },
  /** No rip played, and the Card's facts are still being read: Sell waits for its grade. */
  "reveal-no-rip-reading": {
    app: PERPS,
    screen: { kind: "reveal", card: CARD, buyback: 31_000_000n, alwaysSell: false, facts: "reading" },
  },
  /** The look played no rip: the Card's screen lists the facts the rip would have shown. */
  "reveal-no-rip": {
    app: PERPS,
    screen: { kind: "reveal", card: CARD, buyback: 31_000_000n, alwaysSell: false, facts: FACTS },
  },
  /** The look asked for a short review in place of the rip: the grade first, then the Card. */
  review: { app: PERPS, screen: { kind: "review", card: CARD, facts: FACTS } },
  /** The review waits for the Card's grade before its time starts. */
  "review-reading": { app: PERPS, screen: { kind: "review", card: CARD, facts: "reading" } },
  "reveal-selling": {
    app: PERPS,
    screen: { kind: "reveal", card: CARD, buyback: 31_000_000n, alwaysSell: false, busy: "selling" },
  },
  "always-sell": {
    app: CASINO,
    screen: { kind: "reveal", card: CARD, buyback: 31_000_000n, alwaysSell: true },
  },
  sold: { app: PERPS, screen: { kind: "sold", card: CARD, amount: 31_000_000n } },
  kept: { app: PERPS, screen: { kind: "kept", card: CARD } },
  "packs-light": { app: CASINO, screen: { kind: "packs", packs: PACKS, wallet: WALLET } },
  /** The look gives the App's image as the Packs' mark, with its name above it. */
  "packs-app-image": {
    app: PERPS,
    screen: {
      kind: "packs",
      packs: PACKS,
      wallet: WALLET,
      seal: { image: "/dev/token-logos/round.png", name: "BEN" },
    },
  },
  "packs-token": { app: PERPS, network: "mainnet", screen: { kind: "packs", packs: PACKS, wallet: SHORT } },
  "packs-token-devnet": { app: PERPS, screen: { kind: "packs", packs: PACKS, wallet: SHORT } },
  "token-list-devnet": {
    app: PERPS,
    screen: { kind: "packs", packs: PACKS, wallet: SHORT },
    sheet: TOKEN_SHEET.list,
  },
  "token-list": {
    app: PERPS,
    network: "mainnet",
    screen: { kind: "packs", packs: PACKS, wallet: SHORT },
    sheet: TOKEN_SHEET.list,
  },
  "token-quote": {
    app: PERPS,
    network: "mainnet",
    screen: { kind: "packs", packs: PACKS, wallet: SHORT },
    sheet: TOKEN_SHEET.quote,
  },
  "packs-swapped": {
    app: PERPS,
    network: "mainnet",
    screen: {
      kind: "packs",
      packs: PACKS,
      wallet: WALLET,
      hint: "Your swap went through, so the USDC is in your wallet. Rip pays with it.",
    },
  },
  "reveal-deposit": {
    app: PERPS,
    network: "mainnet",
    screen: { kind: "reveal", card: CARD, buyback: 31_000_000n, alwaysSell: false, deposit: IN_SOL },
  },
  "sold-deposit": { app: PERPS, network: "mainnet", screen: { ...SOLD, deposit: IN_SOL } },
  "sold-deposit-swapping": {
    app: PERPS,
    network: "mainnet",
    screen: { ...SOLD, deposit: IN_SOL, swap: { busy: "Approve the swap in your wallet." } },
  },
  "sold-deposit-refused": { app: PERPS, network: "mainnet", screen: { ...SOLD, deposit: IN_XORA } },
  "sold-deposit-devnet": {
    app: PERPS,
    screen: {
      ...SOLD,
      deposit: IN_SOL,
      swap: { done: { amount: BigInt(IN_SOL.amount), decimals: IN_SOL.decimals } },
    },
  },
  "sold-swapped": {
    app: PERPS,
    network: "mainnet",
    screen: { ...SOLD, deposit: IN_SOL, swap: { done: { amount: 428_100_000n, decimals: 9 } } },
  },
};
