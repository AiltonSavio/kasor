// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { borrowWords, type WaitingState } from "../src/components/borrowWords";
import { CardWait } from "../src/components/CardWait";
import { useSecondTick } from "../src/components/useSecondTick";

vi.mock("../src/components/CardImage", () => ({ CardImage: () => <div className="card-image" /> }));

const T = 1_800_000_000_000;
const about = {
  choice: {
    kind: "perps",
    principal: 15_610_000n,
    minDeadline: 0n,
    market: "SOL",
    side: "long",
    leverage: 3,
  },
  owed: 15_760_000n,
} as const;
const waitingBeforeDeposit: WaitingState = {
  at: "running",
  about,
  step: "secure",
  wallet: false,
  freshPriceAt: T + 42_000,
};

/** The Borrow wait as the Card's screen draws it: the words of the state, at a time that moves each second. */
function Wait({ state }: { state: WaitingState }) {
  const now = useSecondTick(true);
  const view = borrowWords(state, { walletName: "Demo wallet", now });
  return (
    <CardWait
      borrow={view}
      card={{ address: "So11111111111111111111111111111111111111112", name: "Shanks" }}
      actions={view.buttons.map(({ move: _, ...b }) => ({ ...b, onClick: () => {} }))}
    />
  );
}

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
  const text = () => document.querySelector(".card-wait")?.textContent ?? "";

  it("counts down second by second while it waits, with Back on screen", () => {
    act(() => root.render(<Wait state={waitingBeforeDeposit} />));
    expect(text()).toContain("Getting a fresh price");
    expect(text()).toContain("Ready in 42 s");
    act(() => vi.advanceTimersByTime(2_000));
    expect(text()).toContain("Ready in 40 s");
    expect([...document.querySelectorAll(".card-wait-actions button")].map((b) => b.textContent)).toEqual([
      "Back",
    ]);
  });

  it("draws a destructive way on, Give up the Card, in the oxblood variant, as everywhere else", () => {
    act(() =>
      root.render(
        <Wait
          state={{
            at: "stopped",
            about,
            step: "place",
            borrowed: true,
            held: false,
            why: "failed",
            message: "",
            again: false,
          }}
        />,
      ),
    );
    const give = [...document.querySelectorAll(".card-wait-actions button")].find(
      (b) => b.textContent === "Sell Card to repay",
    );
    expect(give?.className).toContain("destructive");
  });
});
