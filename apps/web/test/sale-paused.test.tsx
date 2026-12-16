// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OwnedScreen } from "../src/components/OwnedScreen";
import type { CheckoutBar } from "../src/components/tokens/CardCheckout";
import { parseBulkAvailable } from "../src/lib/cards";
import { buybackRead, keepRevealPrice } from "../src/lib/data/cards";
import { describeError } from "../src/lib/errorWords";
import { prepareCardSale } from "../src/lib/flow";
import { LENDING_OFF } from "../src/lib/lendingOn";
import { SALES_PAUSED } from "../src/lib/salePaused";
import { createRoot, type Root } from "./helpers/dataRoot";

// Ana's Card is bought back for 51 USDC, and the buyback's allowance has fallen to 34: the server marks it paused.
const card = "So11111111111111111111111111111111111111112";
const reveal = {
  packType: "pokemon_25",
  buyback: 51_000_000n,
  buybackEndsAt: undefined,
  card: { address: card, name: "Otter", imageUrl: "", insuredValue: 35, rarity: "Epic" },
};
const bar = (): CheckoutBar => ({
  canDecide: true,
  forToken: true,
  noTokenSale: false,
  keepOffered: true,
  tokenSale: { token: { symbol: "BONK" }, amount: 1_640_212n, decimals: 5 },
  onKeep: () => {},
  onSell: () => {},
  onSellForToken: () => {},
  keepFirst: async () => true,
});
let root: Root;
let host: HTMLDivElement;
const buttons = (label: string) =>
  [...host.querySelectorAll("button")].filter((b) => b.textContent?.toLowerCase().includes(label));
const markedBy = (paused: boolean) =>
  root.client.setQueryData(
    buybackRead(card).queryKey,
    parseBulkAvailable(200, {
      results: [
        { nftAddress: card, available: true, amount: 51_000_000, ...(paused ? { salePaused: true } : {}) },
      ],
    }).get(card) ?? null,
  );
const show = async (checkout?: CheckoutBar) =>
  act(async () =>
    root.render(
      <OwnedScreen
        reveal={reveal}
        justRipped
        canAct
        lending={LENDING_OFF}
        onSell={() => {}}
        onKeep={() => {}}
        checkout={checkout}
      />,
    ),
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal("fetch", async () => Response.json({ facts: [] }));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("reads the server's mark on a Card the allowance cannot pay", () => {
  const offers = parseBulkAvailable(200, {
    results: [
      { nftAddress: "Dear", available: true, amount: "51000000", salePaused: true },
      { nftAddress: "Cheap", available: true, amount: "20000000" },
    ],
  });
  expect(offers.get("Dear")).toEqual({
    available: true,
    price: 51_000_000n,
    expiresAt: undefined,
    paused: true,
  });
  expect(offers.get("Cheap")).toEqual({ available: true, price: 20_000_000n, expiresAt: undefined });
});

it("says selling is paused, turns Sell off and still offers Keep", async () => {
  markedBy(true);
  await show();
  expect(host.textContent).toContain(SALES_PAUSED);
  expect(buttons("sell").length).toBeGreaterThan(0);
  for (const sell of buttons("sell")) expect(sell.disabled).toBe(true);
  expect(buttons("keep")[0]?.disabled).toBe(false);
});

it("does the same for a token checkout's Sell for the token and Sell for USDC", async () => {
  markedBy(true);
  await show(bar());
  expect(host.textContent).toContain(SALES_PAUSED);
  expect(buttons("sell")).toHaveLength(2);
  for (const sell of buttons("sell")) expect(sell.disabled).toBe(true);
  expect(buttons("keep")[0]?.disabled).toBe(false);
});

it("offers Sell as before once the allowance can pay it", async () => {
  markedBy(false);
  await show(bar());
  expect(host.textContent).not.toContain(SALES_PAUSED);
  for (const sell of buttons("sell")) expect(sell.disabled).toBe(false);
});

it("reads the price a rip showed again on the Card's screen, so the server's pause mark reaches it", async () => {
  keepRevealPrice(root.client, { card: { address: card }, buyback: 51_000_000n, buybackEndsAt: undefined });
  expect(root.client.getQueryData(buybackRead(card).queryKey)).toMatchObject({ price: 51_000_000n });
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return Response.json({
      results: [{ nftAddress: card, available: true, amount: 51_000_000, salePaused: true }],
    });
  });
  expect(await root.client.fetchQuery(buybackRead(card))).toMatchObject({ paused: true });
  expect(asked).toEqual(["/api/cc/buyback/available/bulk"]);
});

it("says selling is paused when the server refuses the sale itself", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ code: "SALES_PAUSED", error: SALES_PAUSED }, { status: 503 }),
  );
  const ana = {
    name: "Ana",
    address: address("11111111111111111111111111111111"),
    signTransaction: async (b: Uint8Array) => b,
  };
  const refused = await prepareCardSale(ana, card).catch((error: unknown) => error);
  expect(describeError(refused)).toBe(SALES_PAUSED);
});
