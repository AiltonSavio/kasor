import { describe, expect, it } from "vitest";
import { DURATION, type Input, initial, step, type TimelineState } from "@/lib/rip3d/timeline";

const idle: Input = { cardReady: true };

function run(state: TimelineState, ms: number, input: Input, dt = 16): TimelineState {
  let s = state;
  for (let t = 0; t < ms; t += dt) s = step(s, dt, input);
  return s;
}

describe("the rip's timeline", () => {
  it("lifts the pack, then waits for the Player to tear it", () => {
    let s = initial();
    expect(s.phase).toBe("lift");
    s = run(s, DURATION.lift + 50, idle);
    expect(s.phase).toBe("ready");
    s = run(s, 20_000, idle);
    expect(s.phase).toBe("ready");
  });

  it("tears while the Player drags, and opens the mouth when the tear reaches the far corner", () => {
    let s = run(initial(), DURATION.lift + 50, idle);
    s = step(s, 16, { ...idle, tear: 0.4 });
    expect(s.phase).toBe("tear");
    expect(s.tear).toBeCloseTo(0.4);
    s = step(s, 16, { ...idle, tear: 1 });
    expect(s.phase).toBe("open");
  });

  it("goes back to ready when a short drag mends", () => {
    let s = run(initial(), DURATION.lift + 50, idle);
    s = step(s, 16, { ...idle, tear: 0.3 });
    s = step(s, 16, { ...idle, tear: 0 });
    expect(s.phase).toBe("ready");
  });

  it("holds the pack open with the light pulsing while the Card has not arrived", () => {
    let s = run(initial(), DURATION.lift + 50, idle);
    s = step(s, 16, { cardReady: false, tear: 1 });
    s = run(s, DURATION.open + 3000, { cardReady: false });
    expect(s.phase).toBe("hold");
  });

  it("rises, turns and finishes once the Card is there", () => {
    let s = run(initial(), DURATION.lift + 50, idle);
    s = step(s, 16, { cardReady: false, tear: 1 });
    s = run(s, DURATION.open + 500, { cardReady: false });
    expect(s.phase).toBe("hold");
    s = step(s, 16, idle);
    expect(s.phase).toBe("rise");
    s = run(s, DURATION.rise + 20, idle);
    expect(s.phase).toBe("turn");
    s = run(s, DURATION.turn + 20, idle);
    expect(s.phase).toBe("done");
  });

  it("goes straight from the open mouth into the rise when the Card is already there", () => {
    let s = run(initial(), DURATION.lift + 50, idle);
    s = step(s, 16, { ...idle, tear: 1 });
    s = run(s, DURATION.open + 20, idle);
    expect(s.phase).toBe("rise");
  });

  it("skips to the end once the Card is there, never before", () => {
    let s = step(initial(), 16, { cardReady: false, skip: true });
    expect(s.phase).toBe("hold");
    s = step(s, 16, { cardReady: true, skip: true });
    expect(s.phase).toBe("done");
  });

  it("never runs backwards: done stays done", () => {
    let s = step(initial(), 16, { cardReady: true, skip: true });
    expect(s.phase).toBe("done");
    s = run(s, 1000, { cardReady: true, tear: 0.2 });
    expect(s.phase).toBe("done");
  });
});
