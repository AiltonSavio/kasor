// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { borrowWords } from "../src/components/borrowWords";
import { CardWait } from "../src/components/CardWait";
import { type RunState, startRun } from "../src/lib/runWait";

vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const buttons = () => [...document.querySelectorAll(".card-wait button")].map((b) => b.textContent?.trim());
const mount = (
  shows: { state: RunState } | { borrow: ReturnType<typeof borrowWords> },
  onLeave = vi.fn(),
) => {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => {
    createRoot(host).render(
      <CardWait
        {...("state" in shows ? { ...shows, amount: "$5", walletName: "Phantom" } : shows)}
        card={{ address: "A", name: "Card" }}
        actions={[]}
        onLeave={onLeave}
      />,
    );
  });
  return onLeave;
};

describe("Back while the wallet does not answer", () => {
  it("a single action: no Back at first, a quiet Back after 20 s of waiting for the wallet, and it leaves", () => {
    const leave = mount({ state: { run: "sell", phase: "running", step: 0, approving: true } });
    expect(document.querySelector(".card-wait [role=status]")?.textContent).toContain(
      "Approve in your wallet",
    );
    expect(document.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    expect(buttons()).toEqual([]);
    act(() => vi.advanceTimersByTime(19_000));
    expect(buttons()).toEqual([]);
    act(() => vi.advanceTimersByTime(2_000));
    expect(buttons()).toEqual(["Back"]);
    act(() => (document.querySelector(".card-wait button") as HTMLButtonElement).click());
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("Borrow's wait has the same", () => {
    const about = {
      choice: {
        kind: "perps",
        principal: 5_000_000n,
        minDeadline: 0n,
        market: "SOL",
        side: "long",
        leverage: 3,
      },
      owed: 5_050_000n,
    } as const;
    mount({
      borrow: borrowWords(
        { at: "running", about, step: "secure", wallet: true },
        { walletName: "Phantom", now: 0 },
      ),
    });
    act(() => vi.advanceTimersByTime(21_000));
    expect(buttons()).toEqual(["Back"]);
  });

  it("a run that is not waiting for the wallet never shows it", () => {
    mount({ state: startRun("sell") });
    act(() => vi.advanceTimersByTime(60_000));
    expect(buttons()).toEqual([]);
  });
});

describe("the focus when a wait ends", () => {
  it("lands on the column that scrolls, so the keys scroll the wait and not the page under it", () => {
    mount({ state: { run: "sell", phase: "done" } });
    act(() => vi.runAllTimers());
    expect(document.activeElement?.className).toBe("card-wait-column");
  });
});
