// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BorrowPortsContext } from "../src/components/useBorrowSession";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { capabilitiesRead, lendingReaders, parseCapabilities } from "../src/lib/data/capabilities";
import { markJustRipped } from "../src/lib/justRipped";
import { fakePorts } from "./helpers/borrow-ports";
import { createRoot, type Root } from "./helpers/dataRoot";
import { navigate, RoutedOwnedCard } from "./helpers/routed-owned-card";

const hidden = vi.hoisted(() => ({ now: ["perps"] }));
vi.mock("../src/components/useHidden", () => ({ useHidden: () => hidden.now }));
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
vi.mock("../src/components/TradeTicket", () => ({
  TradeTicket: ({ cannotBorrow }: { cannotBorrow?: string }) => <p>{cannotBorrow ?? "the Borrow sheet"}</p>,
}));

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
const show = async (
  card: { standard?: "pnft" | "legacy" | "compressed"; borrowable: boolean } = { borrowable: true },
) => {
  await act(async () =>
    root.render(
      <StrictMode>
        <BorrowPortsContext.Provider value={fakePorts().ports}>
          <RoutedOwnedCard
            reveal={REVEAL as never}
            {...card}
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
  root.client.setQueryData(capabilitiesRead().queryKey, parseCapabilities({ borrowing: true }));
});
afterEach(() => {
  hidden.now = ["perps"];
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("where perps are unavailable, the Card still offers Borrow, to rip again", async () => {
  navigate("/");
  await show();
  const buttons = [...document.querySelectorAll("button")].map((b) => b.textContent ?? "");
  const borrow = buttons.filter((b) => b.startsWith("Borrow"));
  expect(borrow).toHaveLength(1);
  expect(borrow[0]).toMatch(/^BorrowUp to \$[\d.,]+ to rip again$/);
  expect(buttons.some((b) => b.startsWith("Sell for"))).toBe(true);
  expect(document.body.textContent).not.toContain("Borrowing to trade is not offered in your country.");
});

it("where perps are unavailable, an address that asks for a trade opens the Borrow sheet, which offers Rip again", async () => {
  navigate("/cards/Shanks/trade?tab=perps");
  await show();
  expect(document.body.textContent).toContain("the Borrow sheet");
});

it("keeps Sell available when the Attestor has switched Borrow off", async () => {
  root.client.setQueryData(capabilitiesRead().queryKey, parseCapabilities({ borrowing: false }));
  navigate("/");
  await show();
  const button = (name: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name));
  await vi.waitFor(() => expect(button("Borrow")?.disabled).toBe(true));
  expect(button("Sell")?.disabled).toBe(false);
});

it.each([false, true])("a failed refresh disables Borrow after borrowing was %s", async (borrowing) => {
  const key = capabilitiesRead().queryKey;
  root.client.setQueryData(key, parseCapabilities({ borrowing }));
  navigate("/");
  await show();
  const borrow = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Borrow"));
  await vi.waitFor(() => expect(borrow()?.disabled).toBe(!borrowing));
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await act(async () => {
    await root.client.refetchQueries({ queryKey: capabilitiesRead().queryKey });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(root.client.getQueryData(key)?.borrowing).toBe(borrowing);
  expect(borrow()?.disabled).toBe(true);
  await act(async () => {
    root.client.setQueryData(key, parseCapabilities({ borrowing: true }));
  });
  await vi.waitFor(() => expect(borrow()?.disabled).toBe(false));
});

it("an empty answer keeps Borrow off and Sell available", async () => {
  root.client.setQueryData(capabilitiesRead().queryKey, parseCapabilities({}));
  navigate("/");
  await show();
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.find((b) => b.textContent?.startsWith("Borrow"))?.disabled).toBe(true);
  expect(buttons.find((b) => b.textContent?.startsWith("Sell"))?.disabled).toBe(false);
});

const borrowButton = () =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Borrow"));

it.each(["legacy", "compressed"] as const)(
  "a %s Card recovers without rebuilding its record",
  async (standard) => {
    navigate("/");
    const key = capabilitiesRead().queryKey;
    root.client.setQueryData(key, parseCapabilities({ borrowing: false, [standard]: true }));
    const readers = lendingReaders(root.client);
    const borrowable = await (standard === "legacy" ? readers.legacyLending() : readers.compressedLending());
    await show({ standard, borrowable });
    expect(borrowButton()?.disabled).toBe(true);
    await act(async () => {
      root.client.setQueryData(key, parseCapabilities({ borrowing: true, [standard]: true }));
    });
    await flush();
    expect(borrowButton()?.disabled).toBe(false);
  },
);

it.each([false, undefined, "yes", true])(
  "a newly ripped eligible pNFT stays eligible with pnft=%s",
  async (pnft) => {
    navigate("/");
    root.client.setQueryData(capabilitiesRead().queryKey, parseCapabilities({ borrowing: true, pnft }));
    await show();
    expect(borrowButton()?.disabled).toBe(false);
    await show({ standard: "pnft", borrowable: true });
    expect(borrowButton()?.disabled).toBe(false);
    await show({ standard: "pnft", borrowable: false });
    expect(borrowButton()?.disabled).toBe(true);
  },
);

it("the Card does not pass a background refusal into an open ticket", async () => {
  navigate("/cards/Shanks/trade?tab=perps");
  await show();
  expect(host.textContent).toContain("the Borrow sheet");
  await act(async () => {
    root.client.setQueryData(capabilitiesRead().queryKey, parseCapabilities({ borrowing: false }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(host.textContent).toContain("the Borrow sheet");
});

it("a just-ripped Card with no cached answer waits for the first yes before enabling Borrow", async () => {
  navigate("/");
  markJustRipped(sessionStorage, REVEAL.card.address, "11111111111111111111111111111111");
  const read = capabilitiesRead();
  root.client.removeQueries({ queryKey: read.queryKey });
  let allow!: () => void;
  const pending = new Promise<ReturnType<typeof parseCapabilities>>((resolve) => {
    allow = () => resolve(parseCapabilities({ borrowing: true }));
  });
  const first = root.client.prefetchQuery({ ...read, queryFn: () => pending });
  await show();
  expect(root.client.getQueryData(read.queryKey)).toBeUndefined();
  expect(borrowButton()?.disabled).toBe(true);
  await act(async () => {
    allow();
    await first;
  });
  await vi.waitFor(() => expect(borrowButton()?.disabled).toBe(false));
});

it("mainnet enables Sell and Keep without Borrow or a trade even with lending enabled", async () => {
  const { hiddenFor } = await import("../src/lib/hidden");
  hidden.now = hiddenFor("mainnet");
  markJustRipped(sessionStorage, REVEAL.card.address, "11111111111111111111111111111111");
  for (const path of ["/", "/cards/Shanks/trade?tab=perps"]) {
    act(() => navigate(path));
    await show();
    expect(host.textContent).not.toMatch(/borrow|rip again|perps/i);
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.find((b) => b.textContent?.startsWith("Sell for"))?.disabled, "Sell").toBe(false);
    expect(buttons.find((b) => b.textContent === "Keep")?.disabled, "Keep").toBe(false);
  }
});
