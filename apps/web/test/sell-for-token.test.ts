import { describe, expect, it } from "vitest";
import {
  afterSale,
  type SwapTermsSeen,
  saleNote,
  swapRouteLive,
  tokenSaleOffer,
} from "@/lib/checkout/sellFor";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";

const PUNCH = "PunchWQ1111111111111111111111111111111111111";
// $12.23 of Punch at CoinGecko's price: 3,714.5 Punch with 6 decimals.
const worth = { mint: PUNCH, symbol: "PUNCH", decimals: 6, amount: "3714500000" };

describe("tokenSaleOffer: the gold Sell for the token", () => {
  const rows: [string, Parameters<typeof tokenSaleOffer>[0], ReturnType<typeof tokenSaleOffer>][] = [
    [
      "mainnet, a live route, priced",
      { destination: PUNCH, swapsHere: true, routeLive: true, symbol: "PUNCH", worth },
      { symbol: "PUNCH", about: { amount: 3_714_500_000n, decimals: 6 } },
    ],
    [
      "mainnet, a live route, no CoinGecko price: no amount to put on the button",
      { destination: PUNCH, swapsHere: true, routeLive: true, symbol: "PUNCH", worth: undefined },
      undefined,
    ],
    [
      "mainnet, no route into the token",
      { destination: PUNCH, swapsHere: true, routeLive: false, symbol: "PUNCH", worth },
      undefined,
    ],
    [
      "devnet, priced: a rehearsed delivery",
      { destination: PUNCH, swapsHere: false, routeLive: false, symbol: "PUNCH", worth },
      { symbol: "PUNCH", about: { amount: 3_714_500_000n, decimals: 6 } },
    ],
    [
      "devnet with no price: nothing to simulate",
      { destination: PUNCH, swapsHere: false, routeLive: false, symbol: "PUNCH", worth: undefined },
      undefined,
    ],
    [
      "devnet, a price of nothing",
      {
        destination: PUNCH,
        swapsHere: false,
        routeLive: false,
        symbol: "PUNCH",
        worth: { ...worth, amount: "0" },
      },
      undefined,
    ],
    [
      "a USDC Purchase",
      { destination: null, swapsHere: true, routeLive: true, symbol: "USDC", worth: undefined },
      undefined,
    ],
    [
      "the price read for another token",
      {
        destination: PUNCH,
        swapsHere: false,
        routeLive: false,
        symbol: "PUNCH",
        worth: { ...worth, mint: "x" },
      },
      undefined,
    ],
    [
      "the token's symbol not read yet",
      { destination: PUNCH, swapsHere: true, routeLive: true, symbol: undefined, worth },
      undefined,
    ],
  ];
  it.each(rows)("%s", (_, input, expected) => {
    expect(tokenSaleOffer(input)).toEqual(expected);
  });
});

describe("the gold Sell for the token", () => {
  const about = { amount: 3_714_500_000n, decimals: 6 };
  const offer = (swapsHere: boolean) =>
    tokenSaleOffer({
      destination: PUNCH,
      swapsHere,
      routeLive: swapsHere,
      symbol: "PUNCH",
      image: "p.png",
      worth,
    });
  it("carries the same amount and the token's logo on mainnet and devnet", () => {
    for (const live of [true, false]) expect(offer(live)).toEqual({ symbol: "PUNCH", image: "p.png", about });
  });
  it("needs no words where one approval sells and swaps", () => {
    expect(saleNote(PUNCH, { symbol: "PUNCH", about }, false)).toBeUndefined();
  });
  it("says so only where the sale takes two approvals", () => {
    expect(saleNote(PUNCH, { symbol: "PUNCH", about }, true)).toBe(
      "Two approvals: the sale, then the swap. If the swap fails you hold the USDC and can swap again.",
    );
  });
  it("says the USDC is kept when no swap into the token is offered, and nothing on a USDC Purchase", () => {
    expect(saleNote(PUNCH, undefined, true)).toBe(
      "No swap into this token is available right now. You keep the USDC.",
    );
    expect(saleNote(null, undefined, true)).toBeUndefined();
  });
});

describe("afterSale: what one tap on Sell for the token does once the sale is final", () => {
  const card = { address: "Otter1111111111111111111111111111111111111", name: "Otter", imageUrl: null };
  const receipt = { card, sale: 12_230_000n, saleSignature: "5".repeat(88) };
  const swap: JourneyScreen = { kind: "swap", ...receipt, canDecide: true, usdcKept: false };
  // The button showed about 3,714.5 Punch for the $12.23 Buyback Price.
  const shown = { amount: 3_714_500_000n, decimals: 6, usdc: 12_230_000n };
  const quote = (outAmount: bigint): SwapTermsSeen => ({ id: 1, inAmount: 12_230_000n, outAmount });
  const base = { journey: swap, busy: false, shown, quoted: false, approved: undefined };

  it("asks for the quote of the whole sale after Sell for the token", () => {
    expect(afterSale({ ...base, intent: "token", quote: undefined })).toBe("quote");
  });
  it("asks the wallet at once when the quote pays what the button showed", () => {
    expect(afterSale({ ...base, intent: "token", quoted: true, quote: quote(3_700_000_000n) })).toBe(
      "approve",
    );
  });
  it("scales what was shown to the sale when the sale paid a little less than the Buyback Price", () => {
    const sold = { ...swap, sale: 12_000_000n } as JourneyScreen;
    const q = { id: 1, inAmount: 12_000_000n, outAmount: 3_600_000_000n };
    expect(afterSale({ ...base, journey: sold, intent: "token", quoted: true, quote: q })).toBe("approve");
  });
  it("stops at the terms when the quote pays more than 5% under what the button showed", () => {
    expect(afterSale({ ...base, intent: "token", quoted: true, quote: quote(3_500_000_000n) })).toBe("short");
  });
  it("stops at the terms when the button showed no amount", () => {
    expect(
      afterSale({ ...base, shown: undefined, intent: "token", quoted: true, quote: quote(3_700_000_000n) }),
    ).toBe("wait");
  });
  it("asks the wallet once per quote: a declined approval waits for her", () => {
    expect(
      afterSale({ ...base, intent: "token", quoted: true, quote: quote(3_700_000_000n), approved: 1 }),
    ).toBe("wait");
  });
  it("asks no second quote by itself after a refused or expired swap", () => {
    expect(afterSale({ ...base, intent: "token", quoted: true, quote: undefined })).toBe("wait");
  });
  it("waits while something is in flight", () => {
    expect(afterSale({ ...base, intent: "token", busy: true, quote: undefined })).toBe("wait");
  });
  it("keeps the USDC after Sell for USDC", () => {
    expect(afterSale({ ...base, intent: "usdc", quote: undefined })).toBe("keep-usdc");
  });
  it("offers the terms after a reload, when this visit pressed nothing", () => {
    expect(afterSale({ ...base, intent: undefined, quote: undefined })).toBe("wait");
  });
  it.each<[string, JourneyScreen]>([
    ["a sale still checked", { kind: "selling", card, signature: "5".repeat(88) }],
    ["a swap on its way", { kind: "swapping", ...receipt }],
    ["the USDC kept", { ...swap, usdcKept: true } as JourneyScreen],
    ["another device", { ...swap, canDecide: false } as JourneyScreen],
    ["devnet's sold USDC", { kind: "done", ending: "no-swaps-here", ...receipt }],
  ])("does nothing for %s", (_, journey) => {
    expect(afterSale({ ...base, journey, intent: "token", quote: undefined })).toBe("wait");
  });
});

describe("swapRouteLive: the token can still be bought with the sale, as the server checks before a quote", () => {
  const pack = (state: "available" | "limited" | "unavailable", aboveUsdc?: string) => ({
    eligibility: { state, reason: "", ...(aboveUsdc ? { unquotable: { aboveUsdc, chance: 0.2 } } : {}) },
  });
  const sale = 12_230_000n;
  it.each<[string, Parameters<typeof swapRouteLive>[0], boolean]>([
    ["a Pack on offer", { swapsLive: true, packs: [pack("unavailable"), pack("available")] }, true],
    [
      "a limited Pack that still quotes this sale",
      { swapsLive: true, packs: [pack("limited", "50000000")] },
      true,
    ],
    [
      "a limited Pack that can't quote this sale",
      { swapsLive: true, packs: [pack("limited", "10000000")] },
      false,
    ],
    ["no Pack on offer: the token lost its market", { swapsLive: true, packs: [pack("unavailable")] }, false],
    ["no swaps on this network", { swapsLive: false, packs: [pack("available")] }, false],
    ["the read not back yet", undefined, false],
  ])("%s", (_, report, expected) => {
    expect(swapRouteLive(report, sale)).toBe(expected);
  });
});
