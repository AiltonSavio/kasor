// @vitest-environment happy-dom
// Ticket 53 review: a wait that has asked the wallet for more than about 20 seconds offers a quiet Back, so a sign that never
// settles does not trap the Player. Borrow's wait has the same.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardWait } from "../src/components/CardWait";
import { startRun } from "../src/lib/runWait";
import { startWait, waitReduce } from "../src/lib/wait";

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
const mount = (state: Parameters<typeof CardWait>[0]["state"], onLeave = vi.fn()) => {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => {
    createRoot(host).render(
      <CardWait
        state={state}
        kind="trade"
        amount="$5"
        walletName="Phantom"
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
    const leave = mount({ run: "sell", phase: "running", step: 0, approving: true });
    expect(buttons()).toEqual([]);
    act(() => vi.advanceTimersByTime(19_000));
    expect(buttons()).toEqual([]);
    act(() => vi.advanceTimersByTime(2_000));
    expect(buttons()).toEqual(["Back"]);
    act(() => (document.querySelector(".card-wait button") as HTMLButtonElement).click());
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("Borrow's wait has the same", () => {
    mount(waitReduce(startWait(false), { type: "progress", step: "secure", approving: true }));
    act(() => vi.advanceTimersByTime(21_000));
    expect(buttons()).toEqual(["Back"]);
  });

  it("a run that is not waiting for the wallet never shows it", () => {
    mount(startRun("sell"));
    act(() => vi.advanceTimersByTime(60_000));
    expect(buttons()).toEqual([]);
  });
});
