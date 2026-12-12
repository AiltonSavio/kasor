import { describe, expect, it } from "vitest";
import {
  alongSeal,
  beginDrag,
  dragTo,
  FINISH_FROM,
  FINISH_MS,
  letGo,
  sideOfSwipe,
  stepTear,
  tap,
} from "@/lib/rip3d/tear-control";

const run = (t: ReturnType<typeof beginDrag>, ms: number, dt = 16) => {
  let cur = t;
  let torn = false;
  for (let i = 0; i < ms; i += dt) {
    const r = stepTear(cur, dt);
    cur = r.tear;
    torn = torn || r.torn;
  }
  return { cur, torn };
};

describe("the tear follows the finger", () => {
  it("unzips from the corner the swipe started at", () => {
    expect(sideOfSwipe(40)).toBe("left");
    expect(sideOfSwipe(-40)).toBe("right");
    expect(alongSeal("left", 0.3)).toBeCloseTo(0.3);
    expect(alongSeal("right", 0.3)).toBeCloseTo(0.7);
  });

  it("puts the front at the finger and not ahead of it", () => {
    let t = dragTo(beginDrag("left"), 0.4);
    t = run(t, 400).cur;
    expect(t.front).toBeCloseTo(0.4, 1);
    expect(t.front).toBeLessThanOrEqual(0.4 + 1e-6);
  });

  it("never goes back while the finger is down, even when the finger does", () => {
    let t = dragTo(beginDrag("left"), 0.6);
    t = run(t, 400).cur;
    t = dragTo(t, 0.2);
    t = run(t, 200).cur;
    expect(t.front).toBeGreaterThanOrEqual(0.58);
  });

  it("catches a finger that landed mid-pack in a fraction of a second, not at once", () => {
    const t = dragTo(beginDrag("left"), 0.5);
    const first = stepTear(t, 16).tear.front;
    expect(first).toBeLessThan(0.3);
    expect(run(t, 300).cur.front).toBeCloseTo(0.5, 1);
  });

  it("finishes by itself when let go past a third", () => {
    let t = run(dragTo(beginDrag("left"), FINISH_FROM + 0.05), 400).cur;
    t = letGo(t);
    expect(t.mode).toBe("finish");
    const r = run(t, FINISH_MS + 100);
    expect(r.torn).toBe(true);
    expect(r.cur.front).toBe(1);
  });

  it("settles back when let go early", () => {
    let t = run(dragTo(beginDrag("left"), 0.2), 300).cur;
    t = letGo(t);
    expect(t.mode).toBe("mend");
    const r = run(t, 600);
    expect(r.cur.front).toBe(0);
    expect(r.cur.mode).toBe("idle");
    expect(r.torn).toBe(false);
  });

  it("tears the whole seal for a tap", () => {
    const r = run(tap() as never, FINISH_MS + 100);
    expect(r.torn).toBe(true);
  });

  it("reaches the far corner under the finger and counts it torn", () => {
    const r = run(dragTo(beginDrag("left"), 1), 1500);
    expect(r.torn).toBe(true);
  });
});

it.each(["left", "right"] as const)(
  "measures commitment from contact even near the far edge from %s",
  (side) => {
    const start = side === "left" ? 0.9 : 0.1;
    const drag = dragTo(beginDrag(side, start), side === "left" ? 1 : 0);
    const held = run(drag, 500);
    expect(held.torn).toBe(false);
    expect(run(letGo(held.cur), 400).cur.mode).toBe("idle");
    const fast = dragTo(beginDrag(side, 0.5), side === "left" ? 0.9 : 0.1);
    expect(run(letGo(fast), FINISH_MS + 50).torn).toBe(true);
  },
);

it("catches up to a held finger in the middle without committing a short pull", () => {
  const held = run(dragTo(beginDrag("left", 0.44), 0.54), 150);
  expect(held.cur.front).toBeCloseTo(0.54, 2);
  expect(run(letGo(held.cur), 320).cur.mode).toBe("idle");
});
