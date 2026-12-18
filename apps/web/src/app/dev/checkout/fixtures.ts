import { offeredPacks } from "@/lib/checkout/offer";
import type { CheckoutCard, CheckoutTheme, DepositQuote, WindowSession } from "@/lib/checkout/session";
import type { AppState } from "@/lib/checkoutRun/app";
import { type AppFacts, appScreen, type CheckoutScreen } from "@/lib/checkoutRun/appScreen";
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
export type CheckoutFixture = {
  state: AppState;
  app: typeof PERPS | undefined;
  screen: CheckoutScreen;
  /** The network the screen stands for: mainnet pays with a token and swaps into the app's. */
  network?: "devnet" | "mainnet";
  /** The token sheet, open over the window. */
  sheet?: SheetState;
};

const opened: WindowSession = {
  id: "pack",
  state: "opened",
  app: { ...PERPS, id: "ben" },
  look: { ribbon: "show", reveal: "rip" },
  returnUrl: "https://ben.example",
  packs: PACKS.map((p) => p.pack.code),
};
const light = { ...opened, app: { ...CASINO, id: "carla" } };
const revealed: WindowSession = { ...opened, state: "revealed", wallet: "Ana", card: CARD };
const noRip: WindowSession = { ...revealed, look: { ribbon: "show", reveal: "none" } };
const review: WindowSession = { ...revealed, look: { ribbon: "show", reveal: "review" } };
const sold: WindowSession = { ...revealed, state: "sold", sale: { amount: "31000000", signature: "sale" } };
const price = { buyback: 31000000n };
const withToken = (s: WindowSession, d: DepositQuote) => ({ ...s, app: { ...s.app, depositToken: d.mint } });
function fixture(
  state: AppState,
  facts: AppFacts = {},
  network: "devnet" | "mainnet" = "devnet",
  sheet?: SheetState,
): CheckoutFixture {
  const app = state.session?.app;
  return {
    app: app && { name: app.name, theme: app.theme },
    network,
    state,
    screen: appScreen(state, facts, network === "mainnet"),
    sheet,
  };
}
function packs(wallet: AppFacts["wallet"], network: "devnet" | "mainnet" = "devnet", sheet?: SheetState) {
  return fixture({ session: opened }, { packs: PACKS, wallet }, network, sheet);
}
const solSale = withToken(sold, IN_SOL);
const deposit = { mint: IN_SOL.mint, amount: IN_SOL.amount, decimals: IN_SOL.decimals };
export const CHECKOUT_FIXTURES: Record<string, CheckoutFixture> = {
  loading: fixture({}),
  failed: fixture({}, { failed: "No app is registered with this id." }),
  "packs-connect": packs(undefined),
  packs: packs(WALLET),
  "packs-short": packs({ ...WALLET, balance: 30000000n }),
  "packs-error": fixture(
    { session: opened, notice: "Nothing was paid. Your pack was not bought." },
    { packs: PACKS, wallet: WALLET },
  ),
  waiting: fixture({ session: opened }, { waiting: { id: "earlier", state: "revealed", card: CARD } }),
  opening: fixture({ session: opened, stillOpening: true }),
  // The fixture uses the short mark BEN under the full registered header.
  "packs-app-image": {
    ...fixture(
      {
        session: {
          ...opened,
          app: { ...opened.app, name: "BEN" },
          look: { ...opened.look, packImage: "/dev/token-logos/round.png" },
        },
      },
      { packs: PACKS, wallet: WALLET },
    ),
    app: PERPS,
  },
  "reveal-no-rip": fixture({ session: noRip }, { ...price, cardFacts: FACTS }),
  "reveal-no-rip-reading": fixture({ session: noRip }, price),
  review: fixture({ session: review, reviewing: true }, { ...price, cardFacts: FACTS }),
  "review-reading": fixture({ session: review, reviewing: true }, price),
  reveal: fixture({ session: revealed }, price),
  "reveal-selling": fixture({ session: revealed, busy: "selling" }, price),
  sold: fixture({ session: sold }),
  kept: fixture({ session: { ...revealed, state: "kept" } }),
  "packs-light": fixture({ session: light }, { packs: PACKS, wallet: WALLET }),
  "packs-token": packs(SHORT, "mainnet"),
  "packs-token-devnet": packs(SHORT),
  "token-list-devnet": packs(SHORT, "devnet", TOKEN_SHEET.list),
  "token-list": packs(SHORT, "mainnet", TOKEN_SHEET.list),
  "token-quote": packs(SHORT, "mainnet", TOKEN_SHEET.quote),
  "packs-swapped": fixture(
    { session: opened },
    { packs: PACKS, wallet: WALLET, swappedOnly: true },
    "mainnet",
  ),
  "reveal-deposit": fixture(
    { session: withToken(revealed, IN_SOL) },
    { ...price, deposit: IN_SOL },
    "mainnet",
  ),
  "sold-deposit": fixture({ session: solSale }, { deposit: IN_SOL }, "mainnet"),
  "sold-deposit-swapping": fixture(
    {
      session: solSale,
      busy: "swapping",
      intent: "token",
      quoted: true,
      quote: {
        approvalId: "fixture",
        action: "swap",
        session: solSale,
        transaction: Uint8Array.of(1),
        symbol: IN_SOL.symbol,
        decimals: IN_SOL.decimals,
        solNeedLamports: 900000,
        expires: 61000,
        quote: {
          inAmount: 31000000n,
          outAmount: BigInt(IN_SOL.amount),
          minOut: 425000000n,
          validUntil: 180n,
          impact: 0.1,
          validForSecs: 60,
          feeLamports: 5000,
        },
      },
    },
    { deposit: IN_SOL },
    "mainnet",
  ),
  "sold-deposit-refused": fixture({ session: withToken(sold, IN_XORA) }, { deposit: IN_XORA }, "mainnet"),
  "sold-deposit-devnet": fixture(
    { session: { ...solSale, rehearsedSwap: { ...deposit, rehearsed: true } } },
    { deposit: IN_SOL },
  ),
  "sold-swapped": fixture(
    { session: { ...solSale, swap: { ...deposit, signature: "swap", amount: "428100000" } } },
    { deposit: IN_SOL },
    "mainnet",
  ),
};
