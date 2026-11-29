// Ticket 57, item 4, as picked (round 31, S1): one instruction at a time, by the tear line, instead of two small lines at the
// top; the payment and the opening are shown as a slim progress line under the pack, labelled "Opening your pack".
import { describe, expect, it } from "vitest";
import { ripLine, ripProgress, TEAR_PROMPT } from "@/lib/rip3d/words";

const base = {
  stage: "opening" as const,
  walletName: "Demo wallet",
  hint: false,
  still: false,
};

describe("the one line by the tear line", () => {
  it("while the pack is paid for with a real wallet, asks for the approval", () => {
    expect(ripLine({ ...base, stage: "paying", walletName: "Phantom" })).toBe("Approve in your wallet");
  });
  it("while the demo wallet pays by itself, is empty: the progress line says it", () => {
    expect(ripLine({ ...base, stage: "paying" })).toBeUndefined();
  });
  it("once the pack can be torn, tells the Player how, in the picked words", () => {
    expect(ripLine({ ...base, hint: true })).toBe("Swipe across to tear it open, or tap");
    expect(TEAR_PROMPT).toBe("Swipe across to tear it open, or tap");
  });
  it("says nothing once the tear has started", () => {
    expect(ripLine({ ...base, hint: false })).toBeUndefined();
  });
  it("on the still pack, leaves the instruction to the Open button", () => {
    expect(ripLine({ ...base, still: true })).toBeUndefined();
    expect(ripLine({ ...base, still: true, stage: "paying", walletName: "Phantom" })).toBe(
      "Approve in your wallet",
    );
  });
});

describe("the progress line under the pack", () => {
  it("fills as the purchase goes: paying, opening, pricing, the Card handed over", () => {
    const fills = (["paying", "opening", "pricing", "delivered"] as const).map(
      (stage) => ripProgress(stage, false, undefined)?.fill ?? 0,
    );
    for (let i = 1; i < fills.length; i++) expect(fills[i]).toBeGreaterThan(fills[i - 1] ?? 0);
    expect(fills[0]).toBeGreaterThan(0);
    expect(fills[3]).toBeLessThan(1);
  });
  it('says "Opening your pack" while it pays, and whenever no instruction is shown', () => {
    expect(ripProgress("paying", false, "Approve in your wallet")?.label).toBe("Opening your pack");
    expect(ripProgress("paying", false, undefined)?.label).toBe("Opening your pack");
    expect(ripProgress("opening", false, undefined)?.label).toBe("Opening your pack");
  });
  it("is hidden while the swipe prompt is shown, as in the picked Ready mockup", () => {
    expect(ripProgress("opening", false, TEAR_PROMPT)).toBeUndefined();
    expect(ripProgress("pricing", false, TEAR_PROMPT)).toBeUndefined();
  });
  it("comes back after the tear while the Card is still on its way", () => {
    expect(ripProgress("pricing", false, undefined)).toEqual({ fill: 0.75, label: "Opening your pack" });
  });
  it("is gone once the Card is ready, and when there is no purchase (the dev screen)", () => {
    expect(ripProgress("delivered", true, undefined)).toBeUndefined();
    expect(ripProgress(undefined, false, undefined)).toBeUndefined();
  });
});
