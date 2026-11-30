// @vitest-environment happy-dom
// Ticket 60: while the run waits for Collector Crypt's fresh price the wait says so and counts down, and a refusal for a spent
// price counts down to the fresh one, names only buttons that are there, and tries again by itself when the time is up.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardWait } from "../src/components/CardWait";
import { PLAIN } from "../src/lib/attestMessages";
import { showsNeverShown } from "../src/lib/playerWords";
import {
  startWait,
  type WaitEvent,
  type WaitState,
  waitActions,
  waitReduce,
  waitWords,
} from "../src/lib/wait";

vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));

const T = 1_800_000_000_000;
const trade = { kind: "trade" as const, amount: "$15.61", walletName: "Demo wallet" };
const run = (events: WaitEvent[], resume = false) => events.reduce<WaitState>(waitReduce, startWait(resume));

const waitingBeforeDeposit = run([
  { type: "progress", step: "secure", approving: false, freshPriceAt: T + 42_000 },
]);
const refused = run(
  [
    { type: "progress", step: "borrow", approving: false },
    {
      type: "failed",
      borrowed: false,
      message: "Collector Crypt's price offer ran out. Press Continue to get a fresh one.",
      freshPriceAt: T + 42_000,
    },
  ],
  true,
);

describe("the wait for a fresh price", () => {
  it("says it is getting a fresh price and counts the seconds down", () => {
    expect(waitWords(waitingBeforeDeposit, { ...trade, now: T })).toEqual({
      line: "Getting a fresh price",
      hint: "Ready in 42 s",
    });
    expect(waitWords(waitingBeforeDeposit, { ...trade, now: T + 41_100 }).hint).toBe("Ready in 1 s");
    expect(waitWords(waitingBeforeDeposit, { ...trade, now: T + 50_000 }).hint).toBe("Ready in 0 s");
  });

  it("goes back to the step's own words once the run moves on", () => {
    const s = waitReduce(waitingBeforeDeposit, { type: "progress", step: "secure", approving: true });
    expect(waitWords(s, { ...trade, now: T })).toEqual({
      line: "Securing your Card",
      hint: "Approving with your demo wallet",
    });
  });

  it("offers Back while it waits, so the Player is never held", () => {
    expect(waitActions(waitingBeforeDeposit, { betRetry: false, canContinue: false })).toEqual(["back"]);
    expect(
      waitActions(run([{ type: "progress", step: "secure", approving: false }]), {
        betRetry: false,
        canContinue: false,
      }),
    ).toEqual([]);
  });
});

describe("a refusal for a spent price", () => {
  it("counts down to the fresh price and says the app tries again then", () => {
    const words = waitWords(refused, { ...trade, now: T });
    expect(words.line).toBe("The trade was not opened");
    expect(words.hint).toBe(
      "Collector Crypt's price offer ran out. A fresh one is ready in 42 s, and we will try again then. Your Card is safe: Back leaves it in its Custody.",
    );
    expect(showsNeverShown(words.hint ?? "")).toBe(false);
  });

  it("names only buttons that are on the screen", () => {
    const buttons = waitActions(refused, { betRetry: false, canContinue: true });
    expect(buttons).toEqual(["continue", "back"]);
    for (const reason of ["quote-expired", "quote-does-not-match"]) {
      expect(PLAIN[reason]).not.toMatch(/Borrow again/);
      expect(PLAIN[reason]).toMatch(/Press Continue/);
    }
  });
});

describe("the wait on screen", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });
  const show = (state: WaitState, onFreshPrice?: () => void) =>
    act(() =>
      root.render(
        <CardWait
          state={state}
          kind="trade"
          amount="$15.61"
          walletName="Demo wallet"
          card={{ address: "So11111111111111111111111111111111111111112", name: "Shanks" }}
          plate="Long SOL · 3x · $15.61"
          actions={[
            { label: "Continue", onClick: () => {} },
            { label: "Back", onClick: () => {} },
          ]}
          onFreshPrice={onFreshPrice}
        />,
      ),
    );
  const text = () => document.querySelector(".card-wait")?.textContent ?? "";

  it("counts down second by second while it waits, with Back on screen", () => {
    show(waitingBeforeDeposit);
    expect(text()).toContain("Getting a fresh price");
    expect(text()).toContain("Ready in 42 s");
    act(() => vi.advanceTimersByTime(2_000));
    expect(text()).toContain("Ready in 40 s");
    expect([...document.querySelectorAll(".card-wait-actions button")].map((b) => b.textContent)).toEqual([
      "Continue",
      "Back",
    ]);
  });

  it("draws a destructive way on, Give up the Card, in the oxblood variant, as everywhere else", () => {
    act(() =>
      root.render(
        <CardWait
          state={waitingBeforeDeposit}
          kind="trade"
          amount="$15.61"
          walletName="Demo wallet"
          card={{ address: "So11111111111111111111111111111111111111112", name: "Shanks" }}
          plate="Long SOL · 3x · $15.61"
          actions={[
            { label: "Repay with USDC ($16)", onClick: () => {} },
            { label: "Sell Card to repay", onClick: () => {}, destructive: true },
          ]}
        />,
      ),
    );
    const give = [...document.querySelectorAll(".card-wait-actions button")].find(
      (b) => b.textContent === "Sell Card to repay",
    );
    expect(give?.className).toContain("destructive");
  });

  it("tries again by itself when the fresh price is ready, once, and not after the Player left", () => {
    const again = vi.fn();
    show(refused, again);
    expect(text()).toContain("A fresh one is ready in 42 s");
    act(() => vi.advanceTimersByTime(41_000));
    expect(again).not.toHaveBeenCalled();
    expect(text()).toContain("ready in 1 s");
    act(() => vi.advanceTimersByTime(1_000));
    expect(again).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(10_000));
    expect(again).toHaveBeenCalledTimes(1);

    const later = vi.fn();
    show({ ...refused, freshPriceAt: T + 99_000 } as WaitState, later);
    act(() => root.unmount());
    root = createRoot(host);
    vi.advanceTimersByTime(100_000);
    expect(later).not.toHaveBeenCalled();
  });
});
