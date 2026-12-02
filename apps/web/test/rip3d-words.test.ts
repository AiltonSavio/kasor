import { describe, expect, it } from "vitest";
import { ripWords } from "@/lib/rip3d/words";

const base = {
  stage: "opening" as const,
  walletName: "Demo wallet",
  action: "none" as const,
  cardReady: false,
  tornForMs: null,
};

describe("what the Player sees during a rip", () => {
  it("labels the payment from reservation through confirmation, including while a demo wallet signs", () => {
    const progress = (["reserving", "paying", "confirming"] as const).map((stage) => {
      const words = ripWords({ ...base, stage, walletName: stage === "paying" ? "Demo wallet" : "Phantom" });
      expect(words).toEqual({ progress: { fill: expect.any(Number), label: "Paying for your pack" } });
      return words.progress!.fill;
    });
    expect(progress[0]).toBeGreaterThan(0);
    expect(progress[1]).toBeGreaterThan(progress[0]!);
    expect(progress[2]).toBeGreaterThan(progress[1]!);
    expect(progress[2]).toBeLessThan(1);
  });

  it("asks for wallet approval with an unlabelled line only during signing", () => {
    expect(ripWords({ ...base, stage: "paying", walletName: "Phantom" })).toEqual({
      line: "Approve in your wallet",
      progress: { fill: expect.any(Number) },
    });
  });

  it.each(["opening", "pricing", "delivered", undefined] as const)(
    "at %s replaces payment progress with just the gesture the Player can make",
    (stage) => {
      expect(ripWords({ ...base, stage, action: "tear" })).toEqual({
        line: "Swipe across to tear it open, or tap",
      });
      expect(ripWords({ ...base, stage, action: "none" })).toEqual({});
    },
  );

  it("keeps the line until the paid Pack is on screen, without still labelling it as paying", () => {
    expect(ripWords({ ...base, action: "preparing" })).toEqual({ progress: { fill: 1 } });
    expect(ripWords({ ...base, action: "tear" })).toEqual({ line: "Swipe across to tear it open, or tap" });
  });

  it("after a tear or Open, waits six seconds before saying the Card is on its way", () => {
    expect(ripWords({ ...base, tornForMs: 0 })).toEqual({});
    expect(ripWords({ ...base, tornForMs: 5999 })).toEqual({});
    expect(ripWords({ ...base, tornForMs: 6000 })).toEqual({ line: "Your Card is on its way" });
  });

  it("clears the late line when the Card arrives", () => {
    expect(ripWords({ ...base, stage: "delivered", tornForMs: 7000, cardReady: true })).toEqual({});
  });

  it("says where the Card is once the move to its screen is lost, torn or not (ticket 118)", () => {
    const line = { line: "Your Card is in Your Cards" };
    expect(ripWords({ ...base, stage: "delivered", tornForMs: 7000, moveLost: true })).toEqual(line);
    expect(ripWords({ ...base, stage: "delivered", action: "tear", moveLost: true })).toEqual(line);
  });
});
