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
import { markJustRipped } from "../src/lib/justRipped";
import { currentAddress, navigate, RoutedOwnedCard } from "./helpers/routed-owned-card";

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
vi.mock("../src/lib/usePurchases", () => ({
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
  useRouter: () => ({
    push: (path: string) => navigate(path),
    replace: navigate,
  }),
}));
vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));
vi.mock("../src/components/TradeTicket", () => ({
  TradeTicket: (p: { onBorrow: (c: RunInput["choice"]) => void }) => (
    <>
      <button
        type="button"
        className="ticket-long"
        onClick={() =>
          p.onBorrow({ principal: 10_000_000n, minDeadline: 0n, market: "SOL", side: "long", leverage: 3 })
        }
      >
        Long
      </button>
      <button
        type="button"
        onClick={() =>
          p.onBorrow({
            principal: 10_000_000n,
            minDeadline: 0n,
            pm: {
              market: "test",
              side: "yes",
              minimum: 1,
              end: Math.floor(Date.now() / 1000) + 100,
              title: "Test market",
            },
          })
        }
      >
        Place bet
      </button>
    </>
  ),
}));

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
const onLoanOpen = vi.fn();
const onWaiting = vi.fn();
const flush = () => act(async () => {});
const text = () => document.body.textContent ?? "";
/** Presses the button named `label`, on the wait when it is up (the screen under it may have one of the same name). */
const press = async (label: string | RegExp) => {
  const scope = document.querySelector(".card-wait") ?? document;
  const b = [...scope.querySelectorAll("button")].find((x) =>
    typeof label === "string" ? x.textContent?.trim() === label : label.test(x.textContent ?? ""),
  );
  if (!b) throw new Error(`no ${label} button: ${text()}`);
  await act(async () => b.click());
};
const lastRun = () => hoisted.runs.at(-1) as { input: RunInput; resolve: (o: BorrowOutcome) => void };
const show = async (resume: boolean) => {
  await act(async () =>
    root.render(
      <RoutedOwnedCard
        reveal={REVEAL}
        resume={resume}
        borrowable
        onChanged={onChanged}
        onLoanOpen={onLoanOpen}
        onWaiting={onWaiting}
      />,
    ),
  );
  await flush();
};
/** Opens the ticket and starts one borrow run. */
const startBorrow = async (resume: boolean, button = "Long") => {
  await press(resume ? "Continue" : /^Borrow and trade/);
  await flush();
  await press(button);
};

beforeEach(() => {
  navigate("/");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(1_800_000_000_000);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => Response.json(url === "/api/packs" ? { packs: [] } : { facts: [] })),
  );
  hoisted.runs.length = 0;
  onLoanOpen.mockClear();
  onWaiting.mockClear();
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

it("keeps the allowance refusal on the Reveal when the Player goes back, with Keep and Sell available", async () => {
  markJustRipped(sessionStorage, REVEAL.card.address, "11111111111111111111111111111111");
  await show(false);
  await startBorrow(false);
  const message =
    "Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it. Keep and Sell still work.";
  await act(async () => lastRun().resolve({ ok: false, deposited: false, cannotBorrow: true, message }));
  await press("Back");

  const buttons = [...host.querySelectorAll("button")];
  expect(text()).toContain(message);
  expect(text()).not.toContain("Borrow up to");
  expect(buttons.find((b) => b.textContent?.startsWith("Borrow and trade"))?.disabled).toBe(true);
  expect(buttons.find((b) => b.textContent === "Keep")?.disabled).toBe(false);
  expect(buttons.find((b) => b.textContent?.startsWith("Sell for"))?.disabled).toBe(false);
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

describe("the borrow result", () => {
  const dialogStatus = () => document.querySelector('[role="dialog"] [role="status"]');
  const placed = { ok: true } as const;
  const failed = { ok: true, betFailed: "Order expired" } as const;

  it.each([
    ["Long", placed, "Trade open", "See your Card", undefined],
    ["Place bet", placed, "Bet placed", "See your Card", undefined],
    ["Place bet", failed, "The bet was not placed", "Repay with USDC ($10.10)", "repay"],
    ["Place bet", failed, "The bet was not placed", "Sell Card to repay", "giveup"],
    ["Place bet", failed, "The bet was not placed", "Not now", undefined],
  ] as const)(
    "after %s, %j announces %s once and waits for %s",
    async (button, outcome, result, action, destination) => {
      await show(false);
      await startBorrow(false, button);
      const status = dialogStatus();
      if (!status) throw new Error("Missing borrow status");
      const announcements: (string | null)[] = [];
      const observer = new MutationObserver(() => announcements.push(status.textContent));
      observer.observe(status, { childList: true, characterData: true, subtree: true });
      await act(async () => lastRun().resolve(outcome));
      await act(async () => vi.advanceTimersByTime(60_000));
      observer.disconnect();

      expect(dialogStatus()).toBe(status);
      expect(announcements).toEqual([result]);
      expect(onWaiting).toHaveBeenLastCalledWith(true);
      expect(currentAddress()).toBe(`/cards/${REVEAL.card.address}`);
      expect(onLoanOpen).not.toHaveBeenCalled();

      await press(action);
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(onLoanOpen.mock.calls).toEqual([[destination]]);
      expect(currentAddress()).toBe(`/cards/${REVEAL.card.address}`);
    },
  );
});

// Ticket 46, fourth review: a borrow and bet whose answer was lost may have drawn the Loan. The wait never says it failed, and Back
// reads the Card again from the chain instead of offering it as deposited with nothing owed.
describe("a borrow and bet whose answer was lost", () => {
  it("is not called a failure, and Back reads the Card again without offering it as deposited", async () => {
    const { BUNDLE_UNCONFIRMED } =
      await vi.importActual<typeof import("../src/lib/borrowRun")>("../src/lib/borrowRun");
    await show(false);
    await startBorrow(false);
    const run = lastRun();
    await act(async () =>
      run.resolve({
        ok: false,
        deposited: true,
        unconfirmed: true,
        cannotBorrow: true,
        message: BUNDLE_UNCONFIRMED,
      }),
    );
    await flush();
    expect(text()).toContain("We could not confirm your borrow and bet");
    expect(text()).not.toMatch(/was not placed|was not opened/);
    onChanged.mockClear();
    await press("Back");
    await flush();
    expect(onChanged).toHaveBeenCalled();
    expect(text()).not.toMatch(/nothing is owed|Return the Card|Card deposited/i);
    expect(text()).toContain("Checking your borrow and bet with Solana");
  });
});
