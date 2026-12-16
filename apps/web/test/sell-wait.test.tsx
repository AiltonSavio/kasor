// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BorrowPortsContext } from "../src/components/useBorrowSession";
import { readWalletPayout } from "../src/lib/claimRead";
import { SalePriceChanged } from "../src/lib/errorWords";
import type { Reveal } from "../src/lib/flow";
import { browserStore, recordSold, soldRecord } from "../src/lib/history";
import { loadReceipt } from "../src/lib/receipts";
import { SendMaybeLanded } from "../src/lib/rpcRetry";
import { fakePorts, flush } from "./helpers/borrow-ports";
import { createRoot, type Root } from "./helpers/dataRoot";

const REAL_SIGNATURE =
  "5ysNjYkz8CChxyYxt92xwHeU5sUWWoThEbs2V2J6AmQiG8vbvaqKDnE2gF6GrmeKJSFHGAq19F3g1f3ZY5BGNKem";
const hoisted = vi.hoisted(() => ({
  sellCalls: 0,
  sales: [] as { resolve: (v: unknown) => void; reject: (e: unknown) => void; wallet: unknown }[],
  signFirst: false,
  signs: [] as ((bytes: Uint8Array) => void)[],
  submitted: [] as Uint8Array[],
}));
vi.mock("../src/lib/flow", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/flow")>()),
  sellCard: vi.fn(async (wallet: { signTransaction: (b: Uint8Array) => Promise<Uint8Array> }) => {
    hoisted.sellCalls += 1;
    if (hoisted.signFirst) hoisted.submitted.push(await wallet.signTransaction(new Uint8Array([1])));
    return new Promise((resolve, reject) => {
      hoisted.sales.push({ resolve, reject, wallet });
    });
  }),
}));
vi.mock("../src/lib/claimRead", () => ({ readWalletPayout: vi.fn(async () => 150_000_000n) }));
vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  readLimits: vi.fn(async () => new Promise(() => {})),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: {
      name: "Demo wallet",
      address: "11111111111111111111111111111111",
      signTransaction: (_b: Uint8Array) =>
        new Promise<Uint8Array>((resolve) => {
          hoisted.signs.push(resolve);
        }),
    },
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

/** Code loaded on a press arrives in real time, and a cold load on a busy machine takes longer than waitFor's one second. */
const LOAD_WAIT_MS = 15_000;
let root: Root;
let host: HTMLDivElement;
let onChanged: ReturnType<typeof vi.fn<() => Promise<void>>>;
let mounted = true;
const text = () => document.body.textContent ?? "";
const dots = () =>
  [...document.querySelectorAll(".wait-dot")].map((d) => d.className.replace("wait-dot ", ""));
const press = async (label: string) => {
  const scope = document.querySelector(".card-wait") ?? document;
  const b = [...scope.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label} button: ${text()}`);
  await act(async () => b.click());
};
/** Presses Sell, which loads its sending code on the press, and waits for the sale to start. */
const sell = async () => {
  const before = hoisted.sellCalls;
  await act(async () => (document.querySelector(".sell") as HTMLButtonElement).click());
  await act(() =>
    vi.waitFor(() => expect(hoisted.sellCalls).toBeGreaterThan(before), { timeout: LOAD_WAIT_MS }),
  );
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      // The sold screen reads the Card's facts; none are kept for this test Card.
      String(url).endsWith("/data") ? new Response(null, { status: 404 }) : Response.json({ packs: [] }),
    ),
  );
  hoisted.sales.length = 0;
  hoisted.signs.length = 0;
  hoisted.submitted.length = 0;
  hoisted.signFirst = false;
  localStorage.clear();
  onChanged = vi.fn(async () => {});
  mounted = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <BorrowPortsContext.Provider value={fakePorts().ports}>
        <OwnedCard
          reveal={REVEAL}
          borrowable
          lending={{ borrow: false, ripAgain: false }}
          origin={{ destination: null }}
          onChanged={onChanged}
          onLoanOpen={() => {}}
        />
      </BorrowPortsContext.Provider>,
    ),
  );
  await flush();
});
afterEach(() => {
  if (mounted) act(() => root.unmount());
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

  it("rechecks a confirmed sale's payout without selling again or displaying the quoted price as paid", async () => {
    vi.mocked(readWalletPayout).mockResolvedValueOnce(undefined).mockResolvedValueOnce(151_000_000n);
    await sell();
    await act(async () => hoisted.sales[0].resolve({ signature: REAL_SIGNATURE, refund: 150_000_000n }));
    expect(text()).toContain("Transaction confirmed");
    expect(text()).not.toContain("Paid $150");
    expect(loadReceipt(REVEAL.card.address, "sale")?.signature).toBe(REAL_SIGNATURE);
    const pendingSale = soldRecord(browserStore(), "11111111111111111111111111111111", REVEAL.card.address);
    expect(pendingSale?.signature).toBe(REAL_SIGNATURE);
    expect(pendingSale?.refund).toBeUndefined();
    await press("Try again");
    expect(hoisted.sales).toHaveLength(1);
    expect(text()).toContain("Paid $151 to your wallet");
  });

  it("opening a sold Card or Your Cards repairs a missing payout by the saved signature", async () => {
    const { readSalePayout } = await import("../src/lib/salePayout");
    const owner = "11111111111111111111111111111111" as never;
    const pending = { card: REVEAL.card.address, name: "Shanks", at: 10, signature: REAL_SIGNATURE };
    recordSold(browserStore(), owner, pending);
    vi.mocked(readWalletPayout).mockResolvedValueOnce(151_000_000n);
    expect(await readSalePayout(pending, owner)).toBe(151_000_000n);
    expect(readWalletPayout).toHaveBeenCalledWith(REAL_SIGNATURE, owner);
    expect(soldRecord(browserStore(), owner, pending.card)?.refund).toBe("151000000");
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
    expect(document.querySelector(".sold-sale")).toBeNull();
    await press("See your receipt");
    await vi.waitFor(
      () => expect(document.querySelector(".sold-sale")?.textContent).toContain("150.00 USDC"),
      { timeout: LOAD_WAIT_MS },
    );
    expect(document.querySelector(".sold-next")?.textContent).toBe("Rip another Pack");
  });

  it("the sold record and the receipt are written when the sale is confirmed, so leaving the screen cannot lose them", async () => {
    await sell();
    await act(async () => hoisted.sales[0].resolve({ signature: REAL_SIGNATURE, refund: 150_000_000n }));
    act(() => root.unmount());
    mounted = false;
    expect(soldRecord(browserStore(), "11111111111111111111111111111111", REVEAL.card.address)).toMatchObject(
      {
        signature: REAL_SIGNATURE,
      },
    );
    expect(loadReceipt(REVEAL.card.address, "sale")?.signature).toBe(REAL_SIGNATURE);
  });

  it("a send whose answer was lost says it cannot tell, and offers Check Your Cards instead of Try again", async () => {
    await sell();
    await act(async () => hoisted.sales[0].reject(new SendMaybeLanded()));
    expect(text()).toContain("We can't tell yet if it went through");
    expect(text()).not.toContain("Your Card was not sold");
    const labels = [...document.querySelectorAll(".card-wait button, .card-wait a")].map((b) =>
      b.textContent?.trim(),
    );
    expect(labels).toContain("Check Your Cards");
    expect(labels).not.toContain("Try again");
  });

  it("a price that moved stops the run: no Try again, and Back reads the Card again", async () => {
    await sell();
    await act(async () => hoisted.sales[0].reject(new SalePriceChanged(120_000_000n)));
    expect(text()).toContain("price for this Card has changed");
    const labels = [...document.querySelectorAll(".card-wait button")].map((b) => b.textContent?.trim());
    expect(labels).not.toContain("Try again");
    expect(onChanged).not.toHaveBeenCalled();
    await press("Back");
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("Back while the wallet never answers cancels the run: a sign that returns later sends nothing", async () => {
    hoisted.signFirst = true;
    await sell();
    await act(async () => vi.advanceTimersByTime(21_000));
    await press("Back");
    expect(document.querySelector(".card-wait")).toBeNull();
    await act(async () => hoisted.signs[0](new Uint8Array([7])));
    expect(hoisted.submitted).toHaveLength(0);
    expect(hoisted.sales).toHaveLength(0);
    expect(
      soldRecord(browserStore(), "11111111111111111111111111111111", REVEAL.card.address),
    ).toBeUndefined();
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("there is no Back once the signature is back and the sale is on its way", async () => {
    hoisted.signFirst = true;
    await sell();
    await act(async () => hoisted.signs[0](new Uint8Array([7])));
    expect(hoisted.submitted).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(60_000));
    const labels = [...document.querySelectorAll(".card-wait button")].map((b) => b.textContent?.trim());
    expect(labels).toEqual([]);
  });
});
