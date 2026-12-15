// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";
import type { Pack } from "../src/lib/packs";
import { gradeSplit, NOW } from "./fixtures/pack-split";
import { createRoot } from "./helpers/dataRoot";

const CARLA = "Ca11a111111111111111111111111111111111111111";

vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: { address: CARLA, name: "Test", signTransaction: vi.fn() },
    restoring: false,
    openConnect: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const join = vi.fn<() => Promise<string>>();
vi.mock("../src/lib/packSplit/client", () => ({ joinSplitWithWallet: join }));
const { SplitPanel } = await import("../src/components/SplitPanel");

const PACK = { code: "pokemon_25", name: "Pokémon $25", price: 25, tiers: [] } as unknown as Pack;
const QUESTIONS = [
  {
    id: "rarity",
    title: "How rare is it?",
    answers: [
      { label: "Common: 5,000+ copies", price: "6360000", odds: 50 },
      { label: "Rare: under 75 copies or no count", price: "6330000", odds: 50 },
    ],
  },
] as never;
const PIKACHU = {
  packType: PACK.code,
  buyback: 35_700_000n,
  buybackEndsAt: new Date((NOW + 70 * 3600) * 1000),
  card: {
    address: "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V",
    name: "Pikachu PSA 9",
    imageUrl: "/x.webp",
  },
} as never;

let node: HTMLDivElement;
const button = (name: string) =>
  [...node.querySelectorAll("button")].find((b) => b.textContent?.includes(name));
const tokenLink = () => button("Pay with another token");

async function render(balance: bigint) {
  node = document.createElement("div");
  await act(async () =>
    createRoot(node).render(
      <SplitPanel
        pack={PACK}
        questions={QUESTIONS}
        filling={[]}
        now={NOW}
        payFixture={{ balance, limits: SPEC_LIMITS, held: [PIKACHU] }}
      />,
    ),
  );
}

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => vi.unstubAllGlobals());

describe("Pay with another token on the pack page's seat", () => {
  it("is offered under the wallet, not under a Card, which borrows the seat's USDC", async () => {
    await render(20_000_000n);
    expect(tokenLink()).toBeDefined();
    await act(async () => button("Pikachu")?.click());
    expect(button("Borrow & take")).toBeDefined();
    expect(tokenLink()).toBeUndefined();
    await act(async () => button("Wallet")?.click());
    expect(tokenLink()).toBeDefined();
  });

  it("starts on the Card when the wallet is short, and a tap on the short wallet brings the token payment back", async () => {
    await render(4_200_000n);
    expect(button("Borrow & take")).toBeDefined();
    expect(tokenLink()).toBeUndefined();
    await act(async () => button("Wallet")?.click());
    expect(button("Need $2.16 more")).toBeDefined();
    expect(tokenLink()).toBeDefined();
  });
});

it("shows the seat cost and chance without a second explanation of the winner", async () => {
  await render(20_000_000n);
  expect(node.textContent).not.toContain("One winner");
  expect(node.textContent).toContain("0 of 2");
  await act(async () => button("Rare")?.click());
  expect(button("Rare")?.getAttribute("aria-pressed")).toBe("true");
  expect(button("Rare")?.textContent).toContain("$6.33");
  expect(button("Rare")?.textContent).toContain("50% chance");
});

it("keeps the submitted choice and total while the wallet is open across a refresh", async () => {
  const approval = Promise.withResolvers<string>();
  join.mockReturnValueOnce(approval.promise);
  node = document.createElement("div");
  const root = createRoot(node);
  const show = (taken: boolean) =>
    act(async () =>
      root.render(
        <SplitPanel
          pack={PACK}
          questions={QUESTIONS}
          filling={[
            gradeSplit({
              question: "rarity",
              answers: [
                {
                  label: "Common",
                  price: "5990000",
                  refunded: false,
                  ...(taken ? { holder: "another" } : {}),
                },
                { label: "Rare", price: "6330000", refunded: false, holder: "opener" },
              ],
            }),
          ]}
          now={NOW}
          payFixture={{ balance: 20000000n, limits: SPEC_LIMITS, held: [] }}
        />,
      ),
    );
  await show(false);
  await act(async () => button("Take Common")?.click());
  expect(join).toHaveBeenCalledOnce();
  await show(true);
  expect(button("Take Common · $5.99")?.disabled).toBe(true);
  expect(node.textContent).toContain("1 of 2 seats taken");
  await act(async () => approval.reject(new Error("Cancelled")));
  expect(node.textContent).toContain("0 of 2 seats taken");
  act(() => root.unmount());
});
