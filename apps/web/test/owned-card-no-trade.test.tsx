// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HeldCard } from "../src/components/HeldCard";
import { BorrowPortsContext } from "../src/components/useBorrowSession";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { fakePorts } from "./helpers/borrow-ports";
import { createRoot, type Root } from "./helpers/dataRoot";
import { navigate, RoutedOwnedCard } from "./helpers/routed-owned-card";

vi.mock("../src/components/useHidden", () => ({ useHidden: () => ["predictions", "perps"] }));
vi.mock("../src/lib/data/purchases", () => ({
  usePurchases: () => ({ purchases: [{ card: { address: REVEAL.card.address, final: true } }] }),
}));
vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  readLimits: vi.fn(async () => ({ limits: SPEC_LIMITS, source: "chain" })),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: { name: "Demo wallet", address: "11111111111111111111111111111111", signTransaction: vi.fn() },
    openConnect: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (path: string) => navigate(path), replace: navigate }),
}));
vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));
vi.mock("../src/components/TradeTicket", () => ({ TradeTicket: () => <p>the Borrow sheet</p> }));

const REVEAL = {
  packType: "onepiece_25",
  buyback: 150_000_000n,
  buybackEndsAt: new Date(1_800_000_000_000 + 3 * 86_400_000),
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Shanks",
    imageUrl: "",
    insuredValue: 150,
    rarity: "Common",
  },
} as const;

let root: Root;
let host: HTMLDivElement;
const flush = async () => {
  for (let i = 0; i < 10; i++) await act(async () => {});
};
const show = async () => {
  await act(async () =>
    root.render(
      <StrictMode>
        <BorrowPortsContext.Provider value={fakePorts().ports}>
          <RoutedOwnedCard
            reveal={REVEAL as never}
            borrowable
            onChanged={vi.fn(async () => {})}
            onLoanOpen={vi.fn()}
            onWaiting={vi.fn()}
          />
        </BorrowPortsContext.Provider>
      </StrictMode>,
    ),
  );
  await flush();
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => Response.json(url === "/api/packs" ? { packs: [] } : { facts: [] })),
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("where neither perps nor prediction markets are offered, the Card offers no trade and says why", async () => {
  navigate("/");
  await show();
  const buttons = [...document.querySelectorAll("button")].map((b) => b.textContent ?? "");
  expect(buttons.filter((b) => /Borrow|trade/i.test(b))).toEqual([]);
  expect(buttons.some((b) => b.startsWith("Sell for"))).toBe(true);
  expect(document.body.textContent).toContain("Borrowing to trade is not offered in your country.");
});

it("where neither is offered, an address that asks for the Borrow sheet shows the Card instead", async () => {
  navigate("/cards/Shanks/trade?tab=predictions");
  await show();
  expect(document.body.textContent).not.toContain("the Borrow sheet");
  expect(document.body.textContent).toContain("Borrowing to trade is not offered in your country.");
});

it("a held Card with no trade offered can only be taken back, and says why", async () => {
  await act(async () =>
    root.render(
      <HeldCard
        reveal={REVEAL as never}
        busy={false}
        message="Borrowing to trade is not offered in your country."
        onTakeBack={() => {}}
      />,
    ),
  );
  const buttons = [...document.querySelectorAll("button")].map((b) => b.textContent);
  expect(buttons).toEqual(["Take it back"]);
  expect(document.body.textContent).toContain("Take it back to your wallet.");
  expect(document.body.textContent).not.toMatch(/Borrow against it now/);
  expect(document.body.textContent).toContain("Borrowing to trade is not offered in your country.");
});
