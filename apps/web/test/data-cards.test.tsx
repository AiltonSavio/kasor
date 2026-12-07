// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "./helpers/dataRoot";

const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const CARD = "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z";
const gate = vi.hoisted(() => ({
  picture: undefined as undefined | ((url: string) => void),
  offersFail: false,
}));

vi.mock("../src/lib/loans", async (original) => ({
  ...(await original<typeof import("../src/lib/loans")>()),
  fetchPlayerLoans: async () => [],
}));
vi.mock("../src/lib/cards", async (original) => ({
  ...(await original<typeof import("../src/lib/cards")>()),
  fetchOwnedCards: async () => [
    {
      address: address(CARD),
      owner: address(PLAYER),
      name: "Shanks",
      uri: "u",
      standard: "core",
      borrowable: true,
    },
  ],
}));
vi.mock("../src/lib/cardData", async (original) => ({
  ...(await original<typeof import("../src/lib/cardData")>()),
  fetchBuybacks: async () => {
    if (gate.offersFail) throw new Error("Collector Crypt did not answer");
    return new Map([[CARD, { available: true, price: 150_000_000n, expiresAt: undefined }]]);
  },
}));
vi.mock("../src/lib/cardInfo", async (original) => ({
  ...(await original<typeof import("../src/lib/cardInfo")>()),
  findCardPicture: () => new Promise<string>((resolve) => (gate.picture = resolve)),
}));

const { knownCard, useYours } = await import("../src/lib/data/cards");

const seen: ReturnType<typeof useYours>["yours"][] = [];
const errors: (string | undefined)[] = [];
function Probe() {
  const read = useYours(PLAYER);
  seen.push(read.yours);
  errors.push(read.error);
  return null;
}
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  seen.length = 0;
  errors.length = 0;
  gate.offersFail = false;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("draws the Cards once found and priced, and fills each picture in as it arrives", async () => {
  await act(async () => root.render(<Probe />));
  await flush();
  await flush();
  const first = seen.at(-1);
  expect(first?.held.map((r) => [r.card.name, r.buyback, r.card.imageUrl])).toEqual([
    ["Shanks", 150_000_000n, undefined],
  ]);
  await act(async () => gate.picture?.("https://arweave.net/shanks.png"));
  await flush();
  expect(seen.at(-1)?.held[0]?.card.imageUrl).toBe("https://arweave.net/shanks.png");
});

it("lets a Card's screen draw what Your Cards knew: its name, picture and price", async () => {
  await act(async () => root.render(<Probe />));
  await flush();
  await flush();
  await act(async () => gate.picture?.("https://arweave.net/shanks.png"));
  await flush();
  expect(knownCard(root.client, CARD, PLAYER)).toEqual({
    name: "Shanks",
    imageUrl: "https://arweave.net/shanks.png",
    buyback: { available: true, price: 150_000_000n, expiresAt: undefined },
  });
  expect(knownCard(root.client, "another", PLAYER)).toBeUndefined();
});

it("says the Cards could not be read when their Buyback Prices cannot, instead of listing none", async () => {
  gate.offersFail = true;
  await act(async () => root.render(<Probe />));
  await flush();
  await flush();
  expect(seen.at(-1)).toBeUndefined();
  expect(errors.at(-1)).toBe("Could not read your Cards. Try again in a moment.");
});

it("after an action, refreshes what it can move on a Card and the lending limits, not the Card's picture", async () => {
  const { walletChanged } = await import("../src/lib/data/client");
  const keys = [
    ["card", CARD, "loan"],
    ["card", CARD, "info", PLAYER],
    ["card", CARD, "buyback"],
    ["card", CARD, "picture"],
    ["loan-limits"],
  ];
  for (const key of keys) root.client.setQueryData(key, "held");
  await walletChanged(root.client, PLAYER);
  expect(keys.map((key) => root.client.getQueryState(key)?.isInvalidated)).toEqual([
    true,
    true,
    true,
    false,
    true,
  ]);
});
