import { describe, expect, it } from "vitest";
import type { PublicSessionView } from "@/lib/checkout/session";
import { type JourneyInput, journeyScreen, unfinishedCheckout } from "@/lib/checkout/tokenJourney";
import { tokenCheckoutSettling } from "@/lib/data/checkout";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ANA = "8xAnA1111111111111111111111111111111111111";
const CARD = {
  address: "BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR",
  name: "Glimmer Otter PSA 9",
  imageUrl: null,
};

const session = (over: Partial<PublicSessionView> = {}): PublicSessionView => ({
  id: "a".repeat(32),
  kind: "public",
  state: "opened",
  destination: BONK,
  wallet: ANA,
  source: "direct",
  packs: ["pokemon_25"],
  ...over,
});
const input = (over: Partial<JourneyInput> = {}): JourneyInput => ({
  session: session(),
  holdsSecret: true,
  cardHeld: true,
  swapsLive: true,
  ...over,
});
const sold = (over: Partial<PublicSessionView> = {}) =>
  session({
    state: "sold",
    card: CARD,
    pack: { code: "pokemon_25", price: "25000000", signature: "Pay1" },
    sale: { signature: "Sale1", amount: "31000000" },
    ...over,
  });
const receipt = { paid: { amount: 25_000_000n, signature: "Pay1" }, saleSignature: "Sale1" };

describe("which step of Ana's token checkout shows", () => {
  it("shows the Pack to pay for while nothing is paid, and the opening once the payment is in", () => {
    expect(journeyScreen(input())).toEqual({ kind: "pay" });
    expect(journeyScreen(input({ session: session({ state: "paid" }) }))).toEqual({ kind: "opening" });
  });

  it("never offers the payment again while one she signed is confirming", () => {
    const paying = session({ state: "opened", confirming: { code: "pokemon_25" } });
    expect(journeyScreen(input({ session: paying }))).toEqual({ kind: "confirming" });
  });

  it("offers Keep and Sell on her revealed Card, with its Buyback Price", () => {
    expect(
      journeyScreen(input({ session: session({ state: "revealed", card: CARD }), buyback: 31_000_000n })),
    ).toEqual({ kind: "reveal", card: CARD, buyback: 31_000_000n, canDecide: true });
  });

  it("requires both the secret and confirmed ownership to decide on a revealed Card", () => {
    const choice = input({ session: session({ state: "revealed", card: CARD }), cardHeld: false });
    expect(journeyScreen(choice)).toMatchObject({ kind: "reveal", canDecide: false });
    expect(journeyScreen({ ...choice, session: sold() })).toMatchObject({ kind: "swap", canDecide: true });
  });

  it("waits for a sale on its way instead of offering Keep again", () => {
    const selling = session({ state: "revealed", card: CARD, salePending: "Sale1" });
    expect(journeyScreen(input({ session: selling }))).toEqual({
      kind: "selling",
      card: CARD,
      signature: "Sale1",
    });
  });

  it("asks for the secret's device before any decision on another device", () => {
    const revealed = input({ session: session({ state: "revealed", card: CARD }), holdsSecret: false });
    expect(journeyScreen(revealed)).toMatchObject({ kind: "reveal", canDecide: false });
    expect(journeyScreen({ ...revealed, session: sold() })).toMatchObject({ kind: "swap", canDecide: false });
  });

  it("offers the swap of the sale into her token where swaps run", () => {
    expect(journeyScreen(input({ session: sold() }))).toEqual({
      kind: "swap",
      card: CARD,
      sale: 31_000_000n,
      canDecide: true,
      usdcKept: false,
      ...receipt,
    });
  });

  it("still offers the swap after she kept the USDC, saying she kept it", () => {
    expect(journeyScreen(input({ session: sold({ usdcKept: true }) }))).toMatchObject({
      kind: "swap",
      usdcKept: true,
    });
  });

  it("ends at the sale for a USDC checkout, and on a network where no sale is swapped", () => {
    expect(journeyScreen(input({ session: sold({ destination: null }) }))).toEqual({
      kind: "done",
      card: CARD,
      sale: 31_000_000n,
      ending: "usdc",
      ...receipt,
    });
    expect(journeyScreen(input({ session: sold(), swapsLive: false }))).toMatchObject({
      kind: "done",
      ending: "no-swaps-here",
    });
  });

  it("waits for a swap on its way, holds one that landed unproven, and ends with what she received", () => {
    expect(journeyScreen(input({ session: sold({ swapPending: "Swap1" }) }))).toEqual({
      kind: "swapping",
      card: CARD,
      ...receipt,
      sale: 31_000_000n,
    });
    expect(journeyScreen(input({ session: sold({ swapUnverified: true }) }))).toMatchObject({
      kind: "done",
      ending: "swap-checking",
    });
    const swap = { signature: "Swap1", mint: BONK, amount: "1640212", decimals: 5 };
    expect(journeyScreen(input({ session: sold({ swap }) }))).toEqual({
      kind: "done",
      card: CARD,
      sale: 31_000_000n,
      ending: "swapped",
      swap: { signature: "Swap1", amount: 1_640_212n, decimals: 5 },
      ...receipt,
    });
  });

  it("shows the kept Card, sellable for its token by the device that holds the secret, once it is proved held", () => {
    const kept = session({ state: "kept", card: CARD });
    expect(journeyScreen(input({ session: kept }))).toEqual({
      kind: "kept",
      card: CARD,
      sell: { canDecide: true },
    });
    expect(journeyScreen(input({ session: kept, holdsSecret: false }))).toMatchObject({
      sell: { canDecide: false },
    });
    expect(journeyScreen(input({ session: kept, cardHeld: false }))).toMatchObject({
      sell: { canDecide: false },
    });
    expect(
      journeyScreen(input({ session: session({ state: "kept", card: CARD, destination: null }) })),
    ).toEqual({ kind: "kept", card: CARD });
    expect(journeyScreen(input({ session: session({ ...kept, salePending: "Sale1" }) }))).toEqual({
      kind: "selling",
      card: CARD,
      signature: "Sale1",
    });
  });

  it("shows the loading screen and a failure", () => {
    expect(journeyScreen(input({ session: undefined }))).toEqual({ kind: "loading" });
    expect(journeyScreen(input({ session: undefined, failed: "No such checkout session." }))).toEqual({
      kind: "failed",
      message: "No such checkout session.",
    });
    expect(journeyScreen(input({ session: session({ state: "abandoned" }) }))).toMatchObject({
      kind: "failed",
    });
  });
});

describe("Ana's unfinished checkouts on Your Cards", () => {
  it("says what each waits for", () => {
    const pack = { code: "pokemon_25", price: "25000000", signature: "Pay1" };
    expect(unfinishedCheckout(session({ state: "paid", pack }))?.text).toBe(
      "Your Pack is paid for and opening.",
    );
    expect(unfinishedCheckout(session({ state: "opened", confirming: { code: "pokemon_25" } }))?.text).toBe(
      "Your payment for a Pack is confirming.",
    );
    expect(unfinishedCheckout(session({ state: "revealed", card: CARD, pack }))?.text).toBe(
      "Glimmer Otter PSA 9 waits: keep it or sell it.",
    );
    expect(unfinishedCheckout(sold())?.text).toBe(
      "Sold for $31.00: its USDC waits for the swap into your token.",
    );
  });

  it("opens the Card's screen with the checkout once the Card is known", () => {
    const pack = { code: "pokemon_25", price: "25000000", signature: "Pay1" };
    const onCard = `/cards/${CARD.address}?session=${"a".repeat(32)}`;
    expect(unfinishedCheckout(session({ state: "revealed", card: CARD, pack }))?.href).toBe(onCard);
    expect(
      unfinishedCheckout(session({ state: "revealed", card: CARD, pack, salePending: "Sale1" }))?.href,
    ).toBe(onCard);
    expect(unfinishedCheckout(sold())?.href).toBe(onCard);
  });

  it("opens the token page's wait, with the Pack chosen, while the Card is not known", () => {
    const pack = { code: "pokemon_25", price: "25000000", signature: "Pay1" };
    const wait = `/?token=${BONK}&pack=pokemon_25&session=${"a".repeat(32)}`;
    expect(unfinishedCheckout(session({ state: "paid", pack }))?.href).toBe(wait);
    expect(unfinishedCheckout(session({ state: "opened", confirming: { code: "pokemon_25" } }))?.href).toBe(
      wait,
    );
  });

  it("waits on mainnet USDC's page for a USDC checkout, and skips one with no Pack bound", () => {
    const pack = { code: "pokemon_25", price: "25000000", signature: "Pay1" };
    expect(unfinishedCheckout(session({ state: "paid", destination: null, pack }))?.href).toBe(
      `/?token=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&pack=pokemon_25&session=${"a".repeat(32)}`,
    );
    expect(unfinishedCheckout(session({ state: "paid" }))).toBeUndefined();
  });
});

it("keeps both proof links while USDC awaits a separate swap and never offers a pending Card for sale", () => {
  expect(journeyScreen(input({ session: sold() }))).toMatchObject(receipt);
  expect(
    unfinishedCheckout(session({ state: "revealed", card: CARD, pack: sold().pack, salePending: "Sale1" }))
      ?.text,
  ).toBe("Checking the sale of Glimmer Otter PSA 9.");
});
it("the recorded rehearsal is a completed swap and never waits in Your Cards", () => {
  const session = sold({
    rehearsedSwap: { rehearsed: true, mint: BONK, amount: "163412300000", decimals: 5 },
  });
  expect(journeyScreen(input({ session, swapsLive: false }))).toMatchObject({
    kind: "done",
    ending: "swapped",
    swap: { amount: 163412300000n, decimals: 5, rehearsed: true },
  });
  expect(unfinishedCheckout(session)).toBeUndefined();
});
it("polls an unpriced token sale as a swap on its way", () => {
  const session = sold({ rehearsalPending: true });
  expect(journeyScreen(input({ session, swapsLive: false }))).toMatchObject({
    kind: "swapping",
    sale: 31000000n,
  });
  expect(tokenCheckoutSettling(session)).toBe(true);
});
