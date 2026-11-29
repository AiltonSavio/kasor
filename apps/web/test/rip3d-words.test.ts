// Ticket 57, item 4: one instruction at a time, placed by the tear line, instead of two small lines at the top; the payment
// and the opening are shown as progress (three steps), not as a second sentence.
import { describe, expect, it } from "vitest";
import { ripLine, ripSteps } from "@/lib/rip3d/words";

const base = {
  stage: "opening" as const,
  walletName: "Demo wallet",
  hint: false,
  still: false,
};

describe("the one line on the rip screen", () => {
  it("while the pack is paid for with a real wallet, asks for the approval", () => {
    expect(ripLine({ ...base, stage: "paying", walletName: "Phantom" })).toBe("Approve in your wallet");
  });
  it("while the demo wallet pays by itself, says so", () => {
    expect(ripLine({ ...base, stage: "paying" })).toBe("Paying for your pack");
  });
  it("once the pack can be torn, tells the Player how, by the dotted line", () => {
    expect(ripLine({ ...base, hint: true })).toBe("Swipe along the line to tear it open, or tap");
  });
  it("says nothing once the tear has started (the pack is busy, the steps show the rest)", () => {
    expect(ripLine({ ...base, hint: false })).toBeUndefined();
  });
  it("on the still pack, leaves the instruction to the Open button", () => {
    expect(ripLine({ ...base, still: true })).toBeUndefined();
    expect(ripLine({ ...base, still: true, stage: "paying", walletName: "Phantom" })).toBe(
      "Approve in your wallet",
    );
  });
  it("is never two sentences", () => {
    for (const stage of ["paying", "opening", "pricing", "delivered", undefined] as const) {
      for (const hint of [true, false]) {
        const line = ripLine({ ...base, stage, hint }) ?? "";
        expect(line.split(/[.!?]\s/).length).toBe(1);
      }
    }
  });
});

describe("the progress: pay, open, Card", () => {
  it("pays first", () => {
    expect(ripSteps("paying", false)).toEqual(["now", "todo", "todo"]);
  });
  it("then Collector Crypt opens the pack and prices the Card", () => {
    expect(ripSteps("opening", false)).toEqual(["done", "now", "todo"]);
    expect(ripSteps("pricing", false)).toEqual(["done", "now", "todo"]);
  });
  it("then the Card's own screen is read", () => {
    expect(ripSteps("delivered", false)).toEqual(["done", "done", "now"]);
  });
  it("and the Card is ready", () => {
    expect(ripSteps("delivered", true)).toEqual(["done", "done", "done"]);
  });
  it("is not shown when there is no purchase to follow (the dev screen)", () => {
    expect(ripSteps(undefined, false)).toBeUndefined();
  });
});
