import type { CheckoutScreen } from "@/components/checkout/CheckoutView";
import { offeredPacks } from "@/lib/checkout/offer";
import type { CheckoutCard, CheckoutTheme } from "@/lib/checkout/session";
import type { Pack } from "@/lib/packs";
import homePacks from "../../../../test/fixtures/home/packs.json";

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
const WALLET = { name: "Phantom", balance: 120_000_000n, adding: false };

/** Each state of the checkout window, as the fixture pages and ui-baseline show them. */
export const CHECKOUT_FIXTURES: Record<string, { app: typeof PERPS | undefined; screen: CheckoutScreen }> = {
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
};
