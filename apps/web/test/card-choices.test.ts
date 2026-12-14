import { expect, it } from "vitest";
import { cardChoices } from "@/lib/checkout/cardChoices";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";

const card = { address: "Otter1111111111111111111111111111111111111", name: "Otter", imageUrl: null };
const other = { ...card, address: "Fox11111111111111111111111111111111111111" };
const receipt = { card, sale: 31_000_000n, saleSignature: "5".repeat(88) };

const rows: [string, JourneyScreen, ReturnType<typeof cardChoices>][] = [
  ["the checkout is still read", { kind: "loading" }, { kind: "waiting" }],
  ["the paid Pack is still opening", { kind: "opening" }, { kind: "waiting" }],
  ["the payment is confirming", { kind: "confirming" }, { kind: "waiting" }],
  ["an unpaid checkout", { kind: "pay" }, { kind: "own" }],
  ["a checkout that failed", { kind: "failed", message: "no" }, { kind: "own" }],
  [
    "her Card, held here with the secret",
    { kind: "reveal", card, buyback: 31_000_000n, canDecide: true },
    { kind: "choose", canDecide: true },
  ],
  [
    "her Card, not yet proved held",
    { kind: "reveal", card, buyback: 31_000_000n, canDecide: false },
    { kind: "choose", canDecide: false },
  ],
  [
    "another Card's checkout",
    { kind: "reveal", card: other, buyback: 31_000_000n, canDecide: true },
    { kind: "own" },
  ],
  ["its sale is being checked", { kind: "selling", card, signature: "5".repeat(88) }, { kind: "selling" }],
  [
    "sold, the swap offered",
    { kind: "swap", ...receipt, canDecide: true, usdcKept: false },
    { kind: "sold", sheet: "swap" },
  ],
  [
    "sold, she kept the USDC",
    { kind: "swap", ...receipt, canDecide: true, usdcKept: true },
    { kind: "sold" },
  ],
  [
    "sold, the swap offered on another device",
    { kind: "swap", ...receipt, canDecide: false, usdcKept: false },
    { kind: "sold" },
  ],
  ["sold, swapping", { kind: "swapping", ...receipt }, { kind: "sold", sheet: "swapping" }],
  [
    "sold and swapped",
    {
      kind: "done",
      ending: "swapped",
      ...receipt,
      swap: { signature: "6".repeat(88), amount: 1n, decimals: 5 },
    },
    { kind: "sold", sheet: "swapped" },
  ],
  ["sold for USDC", { kind: "done", ending: "usdc", ...receipt }, { kind: "sold" }],
  ["sold on devnet", { kind: "done", ending: "no-swaps-here", ...receipt }, { kind: "sold" }],
  ["sold, a swap being checked", { kind: "done", ending: "swap-checking", ...receipt }, { kind: "sold" }],
  ["kept", { kind: "kept", card }, { kind: "own" }],
  ["another Card sold", { kind: "done", ending: "usdc", ...receipt, card: other }, { kind: "own" }],
];

it.each(rows)("%s", (_, journey, expected) => {
  expect(cardChoices(journey, card.address)).toEqual(expected);
});

it("shows devnet's simulated delivery after Sell for the token, never after Sell for USDC", () => {
  const devnet: JourneyScreen = { kind: "done", ending: "no-swaps-here", ...receipt };
  expect(cardChoices(devnet, card.address, "token")).toEqual({ kind: "sold", sheet: "devnet-sale" });
  expect(cardChoices(devnet, card.address, "usdc")).toEqual({ kind: "sold" });
  expect(cardChoices(devnet, card.address, undefined)).toEqual({ kind: "sold" });
  const usdcPurchase: JourneyScreen = { kind: "done", ending: "usdc", ...receipt };
  expect(cardChoices(usdcPurchase, card.address, "token")).toEqual({ kind: "sold" });
});
