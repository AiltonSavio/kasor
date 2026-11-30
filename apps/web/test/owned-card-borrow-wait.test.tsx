// @vitest-environment happy-dom
// Ticket 60 on the Card's own screen, with the borrow run replaced: Back and leaving the screen stop a run that waits for a
// fresh price; a Card deposited before Back shows as deposited; a refusal for a spent price is tried again by itself once,
// from where the Card is (its Custody), and then waits for Continue; after a refusal with the Card in its Custody, Back lands
// where Continue is; Continue pressed twice starts one run.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";
import type { BorrowOutcome, runBorrow as RunBorrow } from "../src/lib/borrowRun";
import type { Reveal } from "../src/lib/flow";

type RunInput = Parameters<typeof RunBorrow>[0];
const hoisted = vi.hoisted(() => ({
  runs: [] as { input: unknown; resolve: (o: unknown) => void }[],
}));

vi.mock("../src/lib/borrowRun", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/borrowRun")>()),
  runBorrow: vi.fn(
    (input: unknown) =>
      new Promise((resolve) => {
        hoisted.runs.push({ input, resolve });
      }),
  ),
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
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));
vi.mock("../src/components/OwnedScreen", () => ({
  OwnedScreen: (p: { onBorrow?: () => void }) => (
    <button type="button" onClick={p.onBorrow}>
      Borrow and trade
    </button>
  ),
}));
vi.mock("../src/components/TradeTicket", () => ({
  TradeTicket: (p: { onBorrow: (c: unknown) => void }) => (
    <button
      type="button"
      className="ticket-long"
      onClick={() =>
        p.onBorrow({ principal: 10_000_000n, minDeadline: 0n, market: "SOL", side: "long", leverage: 3 })
      }
    >
      Long
    </button>
  ),
}));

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
const SPENT = "Collector Crypt's price offer ran out. Press Continue to get a fresh one.";

let root: Root;
let host: HTMLDivElement;
let onChanged: ReturnType<typeof vi.fn<() => Promise<void>>>;
const flush = () => act(async () => {});
const text = () => document.body.textContent ?? "";
/** Presses the button named `label`, on the wait when it is up (the screen under it may have one of the same name). */
const press = async (label: string) => {
  const scope = document.querySelector(".card-wait") ?? document;
  const b = [...scope.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label} button: ${text()}`);
  await act(async () => b.click());
};
const lastRun = () => hoisted.runs.at(-1) as { input: RunInput; resolve: (o: BorrowOutcome) => void };
const show = async (resume: boolean) => {
  await act(async () =>
    root.render(
      <OwnedCard reveal={REVEAL} resume={resume} borrowable onChanged={onChanged} onLoanOpen={() => {}} />,
    ),
  );
  await flush();
};
/** Opens the ticket and presses Long: one borrow run starts. */
const startBorrow = async (resume: boolean) => {
  await press(resume ? "Continue" : "Borrow and trade");
  await flush();
  await act(async () => (document.querySelector(".ticket-long") as HTMLButtonElement).click());
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(1_800_000_000_000);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ packs: [] })),
  );
  hoisted.runs.length = 0;
  onChanged = vi.fn(async () => {});
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a run that waits for a fresh price", () => {
  it("Back stops it", async () => {
    await show(false);
    await startBorrow(false);
    const run = lastRun();
    act(() => run.input.onProgress({ step: "secure", approving: false, freshPriceAt: Date.now() + 40_000 }));
    expect(text()).toContain("Getting a fresh price");
    await press("Back");
    expect(run.input.signal?.aborted).toBe(true);
    expect(document.querySelector(".card-wait")).toBeNull();
  });

  it("leaving the screen stops it", async () => {
    await show(false);
    await startBorrow(false);
    const run = lastRun();
    act(() => root.unmount());
    expect(run.input.signal?.aborted).toBe(true);
    root = createRoot(host);
  });

  it("a Card deposited before Back shows as deposited, with Continue", async () => {
    await show(false);
    await startBorrow(false);
    const run = lastRun();
    act(() => run.input.onProgress({ step: "borrow", approving: false, freshPriceAt: Date.now() + 40_000 }));
    await press("Back");
    await act(async () => run.resolve({ ok: false, deposited: true, stopped: true, message: "stopped" }));
    await flush();
    expect(text()).toContain("Card deposited");
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("a refusal for a spent price", () => {
  it("is tried again by itself once, from the Custody, then waits for Continue", async () => {
    await show(false);
    await startBorrow(false);
    expect(lastRun().input.resume).toBe(false);
    await act(async () =>
      lastRun().resolve({ ok: false, deposited: true, message: SPENT, freshPriceAt: Date.now() + 5_000 }),
    );
    await flush();
    expect(text()).toContain("A fresh one is ready in 5 s");
    await act(async () => vi.advanceTimersByTime(5_000));
    expect(hoisted.runs).toHaveLength(2);
    expect(lastRun().input.resume).toBe(true);

    // refused again: no second automatic run, the sentence and Continue instead
    await act(async () =>
      lastRun().resolve({ ok: false, deposited: true, message: SPENT, freshPriceAt: Date.now() + 5_000 }),
    );
    await flush();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(hoisted.runs).toHaveLength(2);
    expect(text()).toContain(SPENT);
    expect(text()).not.toMatch(/ready in \d+ s/);
    await press("Continue");
    expect(hoisted.runs).toHaveLength(3);
  });

  it("after a run from the Custody, Back lands on the Card's screen, where Continue is", async () => {
    await show(true);
    await startBorrow(true);
    expect(lastRun().input.resume).toBe(true);
    await act(async () => lastRun().resolve({ ok: false, deposited: true, message: SPENT }));
    await flush();
    await press("Back");
    expect(document.querySelector(".ticket-long")).toBeNull();
    expect(text()).toContain("Card deposited");
    expect([...document.querySelectorAll("button")].map((b) => b.textContent)).toContain("Continue");
  });

  it("Continue pressed twice starts one run", async () => {
    await show(true);
    await startBorrow(true);
    await act(async () => lastRun().resolve({ ok: false, deposited: true, message: SPENT }));
    await flush();
    const cont = [...document.querySelectorAll(".card-wait button")].find(
      (b) => b.textContent === "Continue",
    );
    await act(async () => {
      (cont as HTMLButtonElement).click();
      (cont as HTMLButtonElement).click();
    });
    expect(hoisted.runs).toHaveLength(2);
  });
});
