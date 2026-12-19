// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CardScreen } from "../src/components/CardScreen";
import { capabilitiesRead, parseCapabilities } from "../src/lib/data/capabilities";
import { markJustRipped } from "../src/lib/justRipped";
import { createRoot, type Root } from "./helpers/dataRoot";

// A rip whose Buyback Price was late leaves the just-ripped mark and no saved reveal: the Card's screen reads both itself.
const card = "So11111111111111111111111111111111111111112";
const player = "11111111111111111111111111111111";
const readPrice = vi.fn<() => Promise<{ available: true; price: bigint } | { available: false }>>();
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
  OwnedCard: ({ reveal }: { reveal: { buyback: bigint } }) => <p>Sell for {String(reveal.buyback)}</p>,
}));
vi.mock("../src/components/LoanView", () => ({ LoanView: () => <p>No Loan screen</p> }));
vi.mock("../src/lib/data/cards", async (original) => ({
  ...(await original<typeof import("../src/lib/data/cards")>()),
  knownCard: () => undefined,
  cardLoanRead: () => ({ queryKey: ["loan"], queryFn: async () => null }),
  cardInfoRead: () => ({
    queryKey: ["info"],
    queryFn: async () => ({ standard: "core", owner: player, name: "Otter" }),
  }),
  buybackRead: () => ({ queryKey: ["price"], queryFn: readPrice }),
}));
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ ok: true, standard: "core" })),
  );
  host = document.createElement("div");
  root = createRoot(host);
  root.client.setQueryData(capabilitiesRead().queryKey, parseCapabilities({ borrowing: true }));
  markJustRipped(sessionStorage, card, player);
  readPrice.mockReset().mockResolvedValue({ available: false });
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

it("reads a just-ripped Card's late price again and shows the Card once it is priced", async () => {
  await act(async () => root.render(<CardScreen card={card} />));
  await advance(100);
  expect(host.textContent).not.toContain("No Loan screen");
  readPrice.mockResolvedValue({ available: true, price: 51000000n });
  await advance(1200);
  expect(host.textContent).toBe("Sell for 51000000");
});

it("says it could not read a just-ripped Card that stays unpriced, keeps catching up on Try again, and never shows the no-Loan view", async () => {
  await act(async () => root.render(<CardScreen card={card} />));
  await advance(3600);
  expect(host.textContent).toContain("Could not read this Card");
  const tryAgain = () =>
    act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Try again")?.click());
  await tryAgain();
  await advance(3600);
  expect(host.textContent).toContain("Could not read this Card");
  expect(host.textContent).not.toContain("No Loan screen");
  readPrice.mockResolvedValue({ available: true, price: 51000000n });
  await tryAgain();
  await advance(100);
  expect(host.textContent).toBe("Sell for 51000000");
});
