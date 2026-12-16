import { describe, expect, it } from "vitest";
import { type SoldSale, soldSale, soldWords } from "@/lib/checkout/soldSale";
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
    "devnet after Sell for the token: rehearsal saved at settlement",
    { kind: "done", ending: "swapped", ...receipt, swap: { ...about, rehearsed: true } },
    "token",
    { ...sold, got: { kind: "token", ...about, rehearsed: true } },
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
    "Sell for the token, then the USDC kept: no swap was made",
    { kind: "swap", ...receipt, canDecide: true, usdcKept: true },
    "token",
    { ...sold, got: { kind: "usdc-left" } },
  ],
  [
    "Sell for USDC, its USDC not yet recorded as kept: no swap is waiting",
    { kind: "swap", ...receipt, canDecide: true, usdcKept: false },
    "usdc",
    { ...sold, got: { kind: "usdc" } },
  ],
  [
    "the swap still offered",
    { kind: "swap", ...receipt, canDecide: true, usdcKept: false },
    "token",
    { ...sold, got: { kind: "swap-offered" } },
  ],
  ["the swap on its way", { kind: "swapping", ...receipt }, "token", { ...sold, got: { kind: "swapping" } }],
  [
    "a swap that landed but cannot be proven",
    { kind: "done", ending: "swap-checking", ...receipt },
    "token",
    { ...sold, got: { kind: "swap-unconfirmed" } },
  ],
  ["not sold", { kind: "reveal", card, buyback: 11_900_000n, canDecide: true }, "token", undefined],
];

it.each(rows)("%s", (_, journey, chosen, expected) => {
  expect(soldSale({ journey, chosen })).toEqual(expected);
});

it("carries what the Pack cost, for the row of the token it was bought on", () => {
  const journey: JourneyScreen = {
    kind: "done",
    ending: "usdc",
    ...receipt,
    paid: { amount: 25_000_000n, signature: SALE },
  };
  expect(soldSale({ journey, chosen: "usdc" })?.packPaid).toBe(25_000_000n);
});

it("states devnet's token sale with no worth when the token has no price", () => {
  const journey: JourneyScreen = { kind: "done", ending: "no-swaps-here", ...receipt };
  expect(soldSale({ journey, chosen: "token" })).toEqual({
    ...sold,
    got: { kind: "usdc" },
  });
});

describe("soldWords: what the sold screen says she got", () => {
  const token = { mint: "Pengu11111111111111111111111111111111111111", symbol: "PENGUIN" };
  const words = (got: SoldSale["got"]) => soldWords({ ...sold, got, token });
  it.each<[string, SoldSale["got"], ReturnType<typeof soldWords>]>([
    [
      "the token, from the USDC",
      { kind: "token", amount: 7_812_000_000n, decimals: 6, signature: SWAP },
      { headline: { amount: 7_812_000_000n, decimals: 6 }, under: "From 11.90 USDC" },
    ],
    [
      "devnet: the same receipt",
      { kind: "token", ...about, rehearsed: true },
      { headline: { amount: about.amount, decimals: about.decimals }, under: "From 11.90 USDC" },
    ],
    ["devnet with no price: the USDC alone", { kind: "usdc" }, { headline: { usdc: "11.90 USDC" } }],
    ["USDC", { kind: "usdc" }, { headline: { usdc: "11.90 USDC" } }],
    [
      "the USDC kept after Sell for the token",
      { kind: "usdc-left" },
      { headline: { usdc: "11.90 USDC" }, under: "You kept the USDC. No swap into PENGUIN was made." },
    ],
    [
      "a swap that waits",
      { kind: "swap-offered" },
      {
        headline: { usdc: "11.90 USDC" },
        under: "Your USDC is in your wallet. The swap into PENGUIN waits for you.",
      },
    ],
    [
      "a swap that cannot be confirmed: the USDC and no token amount",
      { kind: "swap-unconfirmed" },
      {
        headline: { usdc: "11.90 USDC" },
        under:
          "The swap into PENGUIN could not be confirmed. Check your wallet; no other swap is made for this sale.",
      },
    ],
    [
      "a swap on its way",
      { kind: "swapping" },
      { headline: { usdc: "11.90 USDC" }, under: "On its way into PENGUIN." },
    ],
  ])("%s", (_, got, expected) => {
    expect(words(got)).toEqual(expected);
  });
});
it("rounds a sold amount to cents without changing the sale", () => {
  expect(soldWords({ ...sold, usdc: 11747000n, got: { kind: "usdc" } })).toEqual({
    headline: { usdc: "11.75 USDC" },
  });
});
