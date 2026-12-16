// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CardScreen } from "../src/components/CardScreen";
import { stashReveal } from "../src/lib/cardData";
import { capabilitiesRead, parseCapabilities } from "../src/lib/data/capabilities";
import { cardLendingRead } from "../src/lib/data/cardLending";
import { markJustRipped } from "../src/lib/justRipped";
import { createRoot, type Root } from "./helpers/dataRoot";

const card = "So11111111111111111111111111111111111111112";
const player = "11111111111111111111111111111111";
const readOwner = vi.fn<() => Promise<string | undefined>>();
vi.mock("next/navigation", () => ({
  useSelectedLayoutSegment: () => null,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: { address: player }, restoring: false }),
}));
vi.mock("../src/components/useViewer", () => ({ useViewer: () => player }));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("../src/components/tokens/CardCheckout", () => ({
  useCardSale: () => ({ origin: { settled: true, from: { borrow: true, ripAgain: true } }, checkout: {} }),
}));
vi.mock("../src/components/OwnedCard", () => ({
  OwnedCard: ({ borrowable }: { borrowable: boolean }) => <p>{borrowable ? "Borrow" : "Keep"}</p>,
}));
vi.mock("../src/lib/data/cards", () => ({
  knownCard: () => undefined,
  cardLoanRead: () => ({ queryKey: ["loan"], queryFn: async () => null }),
  cardInfoRead: () => ({
    queryKey: ["info"],
    queryFn: async () => ({ standard: "core", owner: await readOwner(), name: "Otter" }),
  }),
  buybackRead: () => ({ queryKey: ["price"], queryFn: async () => ({ available: true, price: 51000000n }) }),
}));
let host: HTMLDivElement;
let root: Root;
const ask = vi.fn(async () => Response.json({ ok: true, standard: "core" }));
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", ask);
  host = document.createElement("div");
  root = createRoot(host);
  root.client.setQueryData(capabilitiesRead().queryKey, parseCapabilities({ borrowing: true }));
  markJustRipped(sessionStorage, card, player);
  stashReveal({
    packType: "pokemon_25",
    buyback: 51000000n,
    buybackEndsAt: undefined,
    card: { address: card, name: "Otter", imageUrl: "", insuredValue: 35, rarity: "Epic" },
  });
  readOwner.mockReset().mockResolvedValue(undefined);
  ask.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
const advance = async (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
it.each(["first arrival", "cached refusal", "retries exhausted"])(
  "waits for a rip and asks immediately on %s",
  async (scenario) => {
    if (scenario !== "first arrival")
      root.client.setQueryData(
        cardLendingRead(card, player).queryKey,
        () => ({ ok: false, reason: "card-not-held" }) as const,
      );
    await act(async () => root.render(<CardScreen card={card} />));
    await advance(100);
    expect(readOwner).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("Keep");
    expect(ask).not.toHaveBeenCalled();
    if (scenario !== "retries exhausted") readOwner.mockResolvedValue(player);
    await advance(scenario === "retries exhausted" ? 3600 : 1200);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("Borrow");
  },
);
it("waits while the purchase still reports delivery in progress", async () => {
  const delivery = (final: boolean) =>
    root.client.setQueryData(["wallet", player, "purchases"], {
      purchases: [{ card: { address: card, final } }],
    });
  delivery(false);
  readOwner.mockResolvedValue(player);
  await act(async () => root.render(<CardScreen card={card} />));
  await advance(100);
  expect(ask).not.toHaveBeenCalled();
  await act(async () => {
    delivery(true);
  });
  await advance(20);
  await advance(20);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(host.textContent).toBe("Borrow");
});
