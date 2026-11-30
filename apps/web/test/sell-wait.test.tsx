// @vitest-environment happy-dom
// Ticket 53: Sell from a Card's own screen (and from the Reveal after a rip, which is the same screen) runs on the same wait as
// Borrow: two real steps, a tick only when the sale is confirmed, a failure that stays with Try again, a double tap that sells once.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reveal } from "../src/lib/flow";

const hoisted = vi.hoisted(() => ({
  sales: [] as { resolve: (v: unknown) => void; reject: (e: unknown) => void; wallet: unknown }[],
}));
vi.mock("../src/lib/flow", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/flow")>()),
  sellCard: vi.fn(
    (wallet: unknown) =>
      new Promise((resolve, reject) => {
        hoisted.sales.push({ resolve, reject, wallet });
      }),
  ),
}));
vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  readLimits: vi.fn(async () => new Promise(() => {})),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: { name: "Demo wallet", address: "11111111111111111111111111111111", signTransaction: vi.fn() },
    openConnect: vi.fn(),
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));
vi.mock("../src/components/OwnedScreen", () => ({
  OwnedScreen: (p: { onSell: () => void }) => (
    <button type="button" className="sell" onClick={p.onSell}>
      Sell
    </button>
  ),
}));
vi.mock("../src/components/SoldView", () => ({ SoldView: () => <p>Card sold receipt</p> }));

const { OwnedCard } = await import("../src/components/OwnedCard");

const REVEAL: Reveal = {
  packType: "onepiece_25",
  buyback: 150_000_000n,
  buybackEndsAt: undefined,
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Shanks",
    imageUrl: "",
    insuredValue: 150,
    rarity: "Common",
  },
};

let root: Root;
let host: HTMLDivElement;
const text = () => document.body.textContent ?? "";
const dots = () =>
  [...document.querySelectorAll(".wait-dot")].map((d) => d.className.replace("wait-dot ", ""));
const press = async (label: string) => {
  const scope = document.querySelector(".card-wait") ?? document;
  const b = [...scope.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label} button: ${text()}`);
  await act(async () => b.click());
};
const sell = () => act(async () => (document.querySelector(".sell") as HTMLButtonElement).click());

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ packs: [] })),
  );
  hoisted.sales.length = 0;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <OwnedCard
        reveal={REVEAL}
        resume={false}
        borrowable
        onChanged={async () => {}}
        onLoanOpen={() => {}}
      />,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Sell on the wait", () => {
  it("shows Selling your Card, ticks only when the sale is confirmed, then Paid to your wallet", async () => {
    await sell();
    expect(text()).toContain("Selling your Card");
    expect(dots()).toEqual(["now", "todo"]);
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(dots()).toEqual(["now", "todo"]);
    await act(async () => hoisted.sales[0].resolve({ signature: "sig", refund: 150_000_000n }));
    expect(text()).toContain("Paid $150 to your wallet");
    expect(dots()).toEqual(["done", "done"]);
  });

  it("a double tap sells once", async () => {
    await act(async () => {
      const b = document.querySelector(".sell") as HTMLButtonElement;
      b.click();
      b.click();
    });
    expect(hoisted.sales).toHaveLength(1);
  });

  it("a failed sale stays on the wait with one sentence and Try again, which sells again", async () => {
    await sell();
    await act(async () => hoisted.sales[0].reject(new Error("You declined in your wallet.")));
    expect(text()).toContain("Your Card was not sold");
    expect(text()).toContain("You declined in your wallet.");
    expect(dots()).toEqual(["failed", "todo"]);
    expect(document.querySelector(".card-wait.failed")).not.toBeNull();
    await press("Try again");
    expect(hoisted.sales).toHaveLength(2);
    expect(dots()).toEqual(["now", "todo"]);
  });

  it("after the result the receipt takes over, after a short hold or at once on a tap", async () => {
    await sell();
    await act(async () => hoisted.sales[0].resolve({ signature: "sig", refund: 150_000_000n }));
    expect(text()).not.toContain("Card sold receipt");
    await press("See your receipt");
    expect(text()).toContain("Card sold receipt");
  });
});
