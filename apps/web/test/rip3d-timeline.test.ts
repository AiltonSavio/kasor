import { describe, expect, it } from "vitest";
import {
  advanceAfterTear,
  HOLD_AT_MS,
  heldElapsed,
  PHASES,
  phaseAt,
  RIP_DURATION_MS,
} from "@/lib/rip3d/timeline";

describe("phaseAt", () => {
  it("is idle until the pack is ripped", () => {
    expect(phaseAt(null)).toEqual({ phase: "idle", t: 0, elapsed: 0 });
  });

  it("starts with the tear the moment the pack is ripped", () => {
    expect(phaseAt(0).phase).toBe("torn");
  });

  it("walks the phases in order, each from 0 to 1", () => {
    const seen: string[] = [];
    for (let ms = 0; ms <= RIP_DURATION_MS; ms += 10) {
      const { phase, t } = phaseAt(ms);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(1);
      if (seen.at(-1) !== phase) seen.push(phase);
    }
    expect(seen).toEqual(PHASES.map((p) => p.phase));
  });

  it("is half way through the tunnel at its midpoint", () => {
    const tunnel = PHASES.find((p) => p.phase === "wind")!;
    const burst = PHASES.find((p) => p.phase === "burst")!;
    const mid = (tunnel.startMs + burst.startMs) / 2;
    expect(phaseAt(mid)).toEqual({ phase: "wind", t: 0.5, elapsed: mid - tunnel.startMs });
  });

  it("stays done after the end", () => {
    expect(phaseAt(RIP_DURATION_MS + 60_000).phase).toBe("done");
    expect(phaseAt(RIP_DURATION_MS + 60_000).t).toBe(1);
  });

  it("has no facts phases: the Card rises, settles and turns onto the Reveal", () => {
    expect(PHASES.map((p) => p.phase)).toEqual(["torn", "wind", "burst", "rise", "settle", "flip", "done"]);
  });

  it("waits for the real Card at the end of the tunnel, before the burst", () => {
    expect(phaseAt(heldElapsed(60_000, false)).phase).toBe("wind");
    expect(HOLD_AT_MS).toBeLessThan(PHASES.find((p) => p.phase === "burst")!.startMs);
    expect(phaseAt(heldElapsed(60_000, true)).phase).toBe("done");
  });

  it("does not slow down before the hold, with or without the Card", () => {
    expect(heldElapsed(1200, false)).toBe(1200);
    expect(heldElapsed(1200, true)).toBe(1200);
  });
});

it("plays the burst from the held frame when a late card arrives unless the player skips", () => {
  const stalled = advanceAfterTear(2100, 200, false, false);
  expect(stalled).toBe(HOLD_AT_MS);
  expect(advanceAfterTear(stalled, 4000, false, false)).toBe(stalled);
  expect(advanceAfterTear(stalled, 16, true, false)).toBe(stalled + 16);
  expect(advanceAfterTear(stalled, 16, false, true)).toBe(stalled);
  expect(advanceAfterTear(stalled, 16, true, true)).toBe(RIP_DURATION_MS);
});
