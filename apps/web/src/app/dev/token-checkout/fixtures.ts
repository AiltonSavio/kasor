import type { TokenCheckoutProps } from "@/components/tokens/TokenCheckoutView";
import type { CheckoutCard, DepositQuote } from "@/lib/checkout/session";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { Pack } from "@/lib/packs";
import type { TokenIdentity } from "@/lib/tokenPack/token";
import homePacks from "../../../../test/fixtures/home/packs.json";

/** Ana buys the $25 One Piece Pack for BONK, pulls Glimmer Otter, sells it for $31 and swaps into BONK. */
const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BONK: TokenIdentity = {
  network: "mainnet",
  mint: BONK_MINT,
  name: "Bonk",
  symbol: "BONK",
  decimals: 5,
};
const PACK =
  (homePacks.packs as Pack[]).find((p) => p.code === "eionepiece_25") ?? (homePacks.packs[0] as Pack);
const CARD: CheckoutCard = {
  address: "BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR",
  name: "Glimmer Otter PSA 9",
  imageUrl: "/slab-glimmer-otter.webp",
};
const SALE = 31_000_000n;
const WORTH: DepositQuote = {
  mint: BONK_MINT,
  symbol: "BONK",
  decimals: 5,
  amount: "163400000000",
  value: "$31.00",
  verdict: "can-pay",
  reason: "Worth $31.00 at CoinGecko's price.",
  attribution: ATTRIBUTION,
};
const RECEIPT = {
  paid: { amount: 25_000_000n, signature: "4Pay".padEnd(88, "x") },
  saleSignature: "5Sa".padEnd(88, "y"),
};
const noop = () => {};

/** The gold Sell for the token, priced as WORTH is. */
const SALE_FOR_BONK = {
  symbol: "BONK",
  about: { amount: BigInt(WORTH.amount), decimals: WORTH.decimals },
  simulated: false,
};

const base: TokenCheckoutProps = {
  mint: BONK_MINT,
  token: BONK,
  pack: PACK,
  screen: { kind: "pay" },
  balance: 82_400_000n,
  walletName: "Phantom",
  worth: undefined,
  quote: undefined,
  busy: undefined,
  notice: undefined,
  paused: false,
  stillOpening: false,
  swapsLive: true,
  on: {
    connect: noop,
    pay: noop,
    payWithToken: noop,
    keep: noop,
    sell: noop,
    sellForToken: noop,
    quote: noop,
    swap: noop,
    keepUsdc: noop,
    again: noop,
  },
};

export const TOKEN_CHECKOUT_FIXTURES: Record<string, TokenCheckoutProps> = {
  pay: base,
  "pay-connect": { ...base, walletName: undefined, balance: undefined },
  opening: { ...base, screen: { kind: "opening" } },
  confirming: { ...base, screen: { kind: "confirming" } },
  reveal: {
    ...base,
    screen: { kind: "reveal", card: CARD, buyback: SALE, canDecide: true },
    worth: WORTH,
    tokenSale: SALE_FOR_BONK,
  },
  "reveal-devnet": {
    ...base,
    swapsLive: false,
    screen: { kind: "reveal", card: CARD, buyback: SALE, canDecide: true },
    worth: WORTH,
    tokenSale: { ...SALE_FOR_BONK, simulated: true },
  },
  "reveal-other-device": {
    ...base,
    screen: { kind: "reveal", card: CARD, buyback: SALE, canDecide: false },
    worth: WORTH,
    notice: "This checkout was opened on another device. Finish it there, or sell the Card from Your Cards.",
  },
  selling: { ...base, screen: { kind: "selling", card: CARD, signature: RECEIPT.saleSignature } },
  swap: {
    ...base,
    screen: { kind: "swap", ...RECEIPT, card: CARD, sale: SALE, canDecide: true, usdcKept: false },
    quote: {
      inAmount: SALE,
      outAmount: 163_400_000_000n,
      minOut: 161_700_000_000n,
      impact: 0.004,
      validForSecs: 60,
    },
  },
  "swap-no-quote": {
    ...base,
    screen: { kind: "swap", ...RECEIPT, card: CARD, sale: SALE, canDecide: true, usdcKept: false },
  },
  "swap-usdc-kept": {
    ...base,
    screen: { kind: "swap", ...RECEIPT, card: CARD, sale: SALE, canDecide: true, usdcKept: true },
  },
  swapping: { ...base, screen: { kind: "swapping", sale: SALE, card: CARD, ...RECEIPT } },
  done: {
    ...base,
    screen: {
      kind: "done",
      card: CARD,
      sale: SALE,
      ending: "swapped",
      swap: { signature: "6Sw".padEnd(88, "z"), amount: 164_021_200_000n, decimals: 5 },
      ...RECEIPT,
    },
  },
  "done-devnet": {
    ...base,
    swapsLive: false,
    screen: { kind: "done", card: CARD, sale: SALE, ending: "no-swaps-here", ...RECEIPT },
  },
  "done-devnet-token": {
    ...base,
    swapsLive: false,
    worth: WORTH,
    soldFor: "token",
    screen: { kind: "done", card: CARD, sale: SALE, ending: "no-swaps-here", ...RECEIPT },
  },
  kept: { ...base, screen: { kind: "kept", card: CARD, buyback: SALE, paid: RECEIPT.paid } },
};
