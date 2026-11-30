// QA on 2026-11-27 (main 9964251). QA1 #1: after a borrow on desktop the Card screen still offered Keep, Sell and Borrow,
// because the hand-over re-read the Card and a node that had not caught up (or a busy network) answered with the Card as it
// was. QA4 #2: a tab left open overstated the wallet by $26.20 after another tab spent from it.
import { describe, expect, it } from "vitest";
import { onPlayerReturns } from "../src/lib/onReturn";
import { handOverToLoan } from "../src/lib/wait";

describe("after a Loan pays out the screen becomes the live Card from the confirmed result", () => {
  it("shows the Loan without re-reading the Card, then closes the wait", async () => {
    const order: string[] = [];
    await handOverToLoan({
      closeTicket: () => order.push("ticket closed"),
      navigate: () => order.push("navigate"),
      showLoan: () => order.push("live Card"),
      closeWait: () => order.push("wait closed"),
    });
    expect(order).toEqual(["ticket closed", "navigate", "live Card", "wait closed"]);
  });
});

describe("balances are read again when the Player comes back to the tab", () => {
  const setup = () => {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
    let calls = 0;
    let clock = 0;
    const stop = onPlayerReturns(
      win,
      doc,
      () => {
        calls++;
      },
      () => clock,
    );
    return {
      win,
      doc,
      calls: () => calls,
      advance: (ms: number) => {
        clock += ms;
      },
      stop,
    };
  };

  it("on focus", () => {
    const t = setup();
    t.win.dispatchEvent(new Event("focus"));
    expect(t.calls()).toBe(1);
  });

  it("when the page becomes visible, not when it is hidden", () => {
    const t = setup();
    t.doc.dispatchEvent(new Event("visibilitychange"));
    expect(t.calls()).toBe(0);
    t.doc.visibilityState = "visible";
    t.doc.dispatchEvent(new Event("visibilitychange"));
    expect(t.calls()).toBe(1);
  });

  it("once for focus and visibility arriving together", () => {
    const t = setup();
    t.doc.visibilityState = "visible";
    t.doc.dispatchEvent(new Event("visibilitychange"));
    t.win.dispatchEvent(new Event("focus"));
    expect(t.calls()).toBe(1);
    t.advance(5000);
    t.win.dispatchEvent(new Event("focus"));
    expect(t.calls()).toBe(2);
  });

  it("stops listening when the screen goes", () => {
    const t = setup();
    t.stop();
    t.win.dispatchEvent(new Event("focus"));
    expect(t.calls()).toBe(0);
  });
});
