import { expect, it } from "vitest";
import { type SoldSale, soldSale } from "@/lib/checkout/soldSale";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";

const card = { address: "Zoro1111111111111111111111111111111111111111", name: "Zoroark", imageUrl: null };
const SALE = "5".repeat(88);
const SWAP = "6".repeat(88);
// Carla's Zoroark sold for 11.90 USDC; at CoinGecko's price that is about 7,855 PENGUIN (6 decimals).
const receipt = { card, sale: 11_900_000n, saleSignature: SALE };
const about = { amount: 7_855_000_000n, decimals: 6 };
const sold = { usdc: 11_900_000n, saleSignature: SALE };

const rows: [string, JourneyScreen, "token" | "usdc" | undefined, SoldSale | undefined][] = [
  [
    "swapped into the token",
    {
      kind: "done",
      ending: "swapped",
      ...receipt,
      swap: { signature: SWAP, amount: 7_812_000_000n, decimals: 6 },
    },
    "token",
    { ...sold, got: { kind: "token", amount: 7_812_000_000n, decimals: 6, signature: SWAP } },
  ],
  [
    "devnet after Sell for the token: USDC paid, the token only as its worth",
    { kind: "done", ending: "no-swaps-here", ...receipt },
    "token",
    { ...sold, got: { kind: "worth", about } },
  ],
  [
    "devnet after Sell for USDC",
    { kind: "done", ending: "no-swaps-here", ...receipt },
    "usdc",
    { ...sold, got: { kind: "usdc" } },
  ],
  [
    "a USDC Purchase",
    { kind: "done", ending: "usdc", ...receipt },
    undefined,
    { ...sold, got: { kind: "usdc" } },
  ],
  [
    "Sell for USDC on mainnet, its USDC kept",
    { kind: "swap", ...receipt, canDecide: true, usdcKept: true },
    "usdc",
    { ...sold, got: { kind: "usdc" } },
  ],
  [
    "Sell for the token whose swap did not run: the USDC stays",
    { kind: "swap", ...receipt, canDecide: true, usdcKept: true },
    "token",
    { ...sold, got: { kind: "usdc-left" } },
  ],
  [
    "the swap still offered",
    { kind: "swap", ...receipt, canDecide: true, usdcKept: false },
    "token",
    { ...sold, got: { kind: "swap-offered" } },
  ],
  ["the swap on its way", { kind: "swapping", ...receipt }, "token", { ...sold, got: { kind: "swapping" } }],
  [
    "a swap Kasor still checks",
    { kind: "done", ending: "swap-checking", ...receipt },
    "token",
    { ...sold, got: { kind: "swapping" } },
  ],
  ["not sold", { kind: "reveal", card, buyback: 11_900_000n, canDecide: true }, "token", undefined],
];

it.each(rows)("%s", (_, journey, chosen, expected) => {
  expect(soldSale({ journey, chosen, worth: about })).toEqual(expected);
});

it("states devnet's token sale with no worth when the token has no price", () => {
  const journey: JourneyScreen = { kind: "done", ending: "no-swaps-here", ...receipt };
  expect(soldSale({ journey, chosen: "token", worth: undefined })).toEqual({
    ...sold,
    got: { kind: "worth" },
  });
});
