import { describe, expect, it } from "vitest";
import { type OrbitHold, orbitHeld, orbitHoldAfter } from "../src/lib/packSplit/orbitHold";

const run = (events: Parameters<typeof orbitHoldAfter>[1][]) =>
  orbitHeld(events.reduce<OrbitHold>(orbitHoldAfter, { hovered: false, keyboard: false }));

describe("when a split's seats stop turning", () => {
  it("keeps turning after a tap on a phone: sharing an answer leaves the seat focused, and nothing ever leaves it", () => {
    expect(
      run([
        { type: "pointerenter", pointer: "touch" },
        { type: "focus", keyboardInside: false },
        { type: "pointerleave", pointer: "touch" },
      ]),
    ).toBe(false);
  });

  it("holds still under a mouse, so a seat can be clicked, and turns again when the mouse leaves", () => {
    expect(run([{ type: "pointerenter", pointer: "mouse" }])).toBe(true);
    expect(
      run([
        { type: "pointerenter", pointer: "mouse" },
        { type: "focus", keyboardInside: false },
        { type: "pointerleave", pointer: "mouse" },
      ]),
    ).toBe(false);
  });

  it("holds still while the keyboard's focus is on a seat, and turns again when it moves on", () => {
    expect(run([{ type: "focus", keyboardInside: true }])).toBe(true);
    expect(
      run([
        { type: "focus", keyboardInside: true },
        { type: "focus", keyboardInside: false },
      ]),
    ).toBe(false);
  });
});
