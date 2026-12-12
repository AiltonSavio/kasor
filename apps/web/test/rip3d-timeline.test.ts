import { describe, expect, it } from "vitest";
import {
  advanceAfterTear,
  detailAt,
  exposureAt,
  HOLD_AT_MS,
  heldElapsed,
  PHASES,
  phaseAt,
  RIP_DURATION_MS,
  scheduleFor,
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

  it("swells the slab's own glow behind it and lets it fall back, with no white-out", () => {
    expect(exposureAt(2199)).toEqual({ glow: 0 });
    expect(exposureAt(2600).glow).toBeGreaterThan(0.2);
    expect(exposureAt(2900).glow).toBeGreaterThan(0.9);
    expect(exposureAt(3600)).toEqual({ glow: 0 });
    let last = 0;
    for (let ms = 2200; ms < 3600; ms += 10) {
      const g = exposureAt(ms).glow;
      expect(Math.abs(g - last)).toBeLessThan(0.08);
      last = g;
    }
  });

  it("starts details during the rise, giving each supplied detail a readable beat before the flip", () => {
    for (const count of [0, 1, 2, 3]) {
      const phases = scheduleFor(count);
      expect(phaseAt(advanceAfterTear(0, 0, true, true, phases), phases).phase).toBe("done");
      const seen = new Set<number>();
      for (let ms = 0; ms < RIP_DURATION_MS; ms += 20) {
        const cue = detailAt(ms, count);
        if (!cue || cue.opacity < 0.95) continue;
        seen.add(cue.index);
        expect(["details"]).toContain(phaseAt(ms, phases).phase);
      }
      expect([...seen]).toEqual(Array.from({ length: count }, (_, i) => i));
      expect(phases.some((p) => p.phase === "details")).toBe(count > 0);
      if (count > 0) {
        expect(phaseAt(3800, phases).phase).toBe("rise");
        expect(detailAt(3900 + 500, count)).toMatchObject({ index: 0, opacity: 1 });
      }
    }
  });

  it("keeps each fact on screen for 2.4 s, fully readable for most of it, however many there are", () => {
    for (const count of [1, 2, 3]) {
      const phases = scheduleFor(count);
      expect(phases.find((p) => p.phase === "flip")?.startMs).toBe(3900 + 2400 * count);
      const readableMs = Array.from({ length: count }, () => 0);
      for (let ms = 3900; ms < 3900 + 2400 * count; ms += 10) {
        const cue = detailAt(ms, count);
        if (cue && cue.opacity >= 0.95) readableMs[cue.index] = (readableMs[cue.index] ?? 0) + 10;
      }
      for (const ms of readableMs) expect(ms).toBeGreaterThanOrEqual(1800);
    }
    expect(scheduleFor(0).find((p) => p.phase === "flip")?.startMs).toBe(3900);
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

it("keeps the full three-detail sequence on the next opening and lets Skip go straight to the delivered Card", () => {
  const repeat = scheduleFor(3);
  expect(repeat).toEqual(PHASES);
  expect(phaseAt(3900, repeat).phase).toBe("details");
  expect(phaseAt(11100, repeat).phase).toBe("flip");
  expect(advanceAfterTear(400, 16, false, true, repeat)).toBe(HOLD_AT_MS);
  expect(advanceAfterTear(HOLD_AT_MS, 16, true, true, repeat)).toBe(RIP_DURATION_MS);
});
