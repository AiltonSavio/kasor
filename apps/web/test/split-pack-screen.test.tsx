// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mintIdentityRead } from "../src/lib/data/tokenPacks";
import type { SplitSummary } from "../src/lib/packSplit/types";
import type { SplitContext } from "../src/lib/tokenPack/community";
import { BEN as ANA, gradeSplit, NOW } from "./fixtures/pack-split";
import { createRoot } from "./helpers/dataRoot";

const BEN = "Ca11a111111111111111111111111111111111111111";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const on = (mint: string, over: Partial<SplitContext> = {}): SplitContext => ({
  network: "devnet",
  mint,
  page: "",
  revision: 0,
  source: "page",
  ...over,
});
/** Ana's Split: she holds Common and Rare is free. */
const waiting = (context: SplitContext): SplitSummary =>
  gradeSplit({
    context,
    machine: "pokemon_50",
    question: "rarity",
    answers: [
      { label: "Common", price: "12410000", holder: ANA, refunded: false },
      { label: "Rare", price: "37590000", refunded: false },
    ],
  });
const QUESTIONS = [
  {
    id: "rarity",
    title: "How rare is it?",
    answers: [
      { label: "Common", price: "12410000", odds: 50 },
      { label: "Rare", price: "37590000", odds: 50 },
    ],
  },
];
const PACK = {
  code: "pokemon_50",
  name: "Pokémon Storm Peak",
  price: 50,
  buybackPct: 85,
  category: { id: "pokemon", label: "Pokémon" },
  tiers: [],
};

let filling: SplitSummary[] = [];
/** What the list says when it is read again at the press; none when that read fails. */
let latest: SplitSummary[] | undefined;
const push = vi.fn();
const join = vi.fn(async (..._: unknown[]) => "joined");
const open = vi.fn(async (..._: unknown[]) => "new-split");
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));
vi.mock("../src/components/PageOffers", () => ({ useOffersOnScreen: () => undefined }));
vi.mock("../src/components/PackFacts", () => ({ PackFacts: () => null }));
vi.mock("../src/components/useViewer", () => ({ useViewer: () => BEN }));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: { address: BEN, name: "Test" }, restoring: false, openConnect: vi.fn() }),
}));
vi.mock("../src/lib/data/packs", () => ({ usePackList: () => ({ packs: [PACK] }) }));
vi.mock("../src/lib/data/wallet", () => ({ useUsdcBalance: () => ({ balance: 100_000_000n }) }));
vi.mock("../src/lib/data/splits", () => ({
  useTokenSplit: () => ({ data: QUESTIONS }),
  useFillingSplits: () => ({ filling, now: NOW }),
  fillingSplitsRead: () => ({
    queryKey: ["latest"],
    queryFn: async () => {
      if (latest) return latest;
      throw new Error("the list could not be read");
    },
    retry: false,
  }),
}));
vi.mock("../src/lib/packSplit/client", () => ({ joinSplitWithWallet: join, openSplitWithWallet: open }));
const { SplitPackScreen } = await import("../src/components/SplitPackScreen");

let node: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
async function show(context: SplitContext) {
  node = document.createElement("div");
  root = createRoot(node);
  for (const [mint, symbol] of [
    [BONK, "Bonk"],
    [WIF, "WIF"],
  ])
    root.client.setQueryData(mintIdentityRead(mint).queryKey, {
      network: "mainnet",
      mint,
      symbol,
      name: symbol,
      image: `/${symbol}.png`,
      decimals: 5,
    });
  await act(async () => root.render(<SplitPackScreen code="pokemon_50" context={context} />));
}
const button = (name: string) =>
  [...node.querySelectorAll("button")].find((b) => b.textContent?.includes(name));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
  vi.clearAllMocks();
  latest = [];
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it.each([
  ["another token's page", on(WIF)],
  ["the same token's page", on(BONK, { page: "b".repeat(32), revision: 3 })],
])("pairs a Player from %s with the Split that waits, for their own token", async (_, context) => {
  filling = [waiting(on(BONK))];
  await show(context);
  // Ana's Answer is hers, so Ben is given the other one.
  expect(button("Common")?.disabled).toBe(true);
  await act(async () => button("Take Rare · $37.59")?.click());
  expect(open).not.toHaveBeenCalled();
  expect(join).toHaveBeenCalledWith(
    expect.objectContaining({ address: BEN }),
    filling[0],
    1,
    expect.objectContaining({ storefront: context }),
  );
  expect(push).toHaveBeenCalledWith(`/splits/${filling[0].address}?token=${context.mint}`);
});

it("opens a Split of their own when the one that waits is another network's", async () => {
  filling = [waiting(on(BONK, { network: "mainnet" }))];
  await show(on(WIF));
  await act(async () => button("Take Common")?.click());
  expect(join).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalled();
});

it("shows the viewer's own token on the Pack and Ana's on the Answer she holds", async () => {
  filling = [waiting(on(BONK))];
  await show(on(WIF));
  expect(node.querySelector(".split-pack-stage-art image")?.getAttribute("href")).toBe("/WIF.png");
  expect(button("Common")?.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("Playing for Bonk");
  expect(button("Common")?.querySelector("img")?.getAttribute("src")).toBe("/Bonk.png");
  expect(button("Rare")?.querySelector("[role=img]")).toBeNull();
  expect(node.querySelector(".split-filling-row")?.getAttribute("href")).toContain(`?token=${WIF}`);
});

it("joins a Split opened since the list was read, in place of opening another", async () => {
  filling = [];
  latest = [waiting(on(BONK))];
  await show(on(WIF));
  await act(async () => button("Rare")?.click());
  await act(async () => button("Take Rare · $37.59")?.click());
  expect(open).not.toHaveBeenCalled();
  expect(join).toHaveBeenCalledWith(
    expect.objectContaining({ address: BEN }),
    latest[0],
    1,
    expect.objectContaining({ storefront: on(WIF) }),
  );
  expect(push).toHaveBeenCalledWith(`/splits/${latest[0].address}?token=${WIF}`);
});

it.each([
  ["holds the Answer pressed", [waiting(on(BONK))], "Common"],
  ["cannot be read again", undefined, "Rare"],
])("opens a new Split when the one that waits %s", async (_, list, answer) => {
  filling = [];
  latest = list;
  await show(on(WIF));
  await act(async () => button(answer)?.click());
  await act(async () => button(`Take ${answer}`)?.click());
  expect(join).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledTimes(1);
});

it("takes the Player to the seat an earlier press paid for", async () => {
  const { EarlierSeat } = await import("../src/lib/packSplit/paidSeat");
  filling = [];
  open.mockRejectedValueOnce(new EarlierSeat("Paid"));
  await show(on(WIF));
  await act(async () => button("Take Common")?.click());
  expect(push).toHaveBeenCalledWith(`/splits/Paid?token=${WIF}`);
});
