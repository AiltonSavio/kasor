import { describe, expect, it } from "vitest";
import { poseAt } from "@/lib/rip3d/pose";
import { DURATION, type TimelineState } from "@/lib/rip3d/timeline";

const at = (phase: TimelineState["phase"], t = 0, tear = 0): TimelineState => ({
  phase,
  t,
  tear,
  skipped: false,
});

describe("the rip's pose at each moment", () => {
  it("rests where the pack was before it lifts", () => {
    const p = poseAt(at("lift", 0), 0);
    expect(p.lift).toBe(0);
    expect(p.mouth).toBe(0);
    expect(p.slabBlend).toBe(0);
  });

  it("swells the glow as the pack lifts and again as the mouth opens", () => {
    const rest = poseAt(at("lift", 0), 0).glow;
    const lifted = poseAt(at("ready"), 0).glow;
    const open = poseAt(at("hold", 100), 0).glow;
    expect(lifted).toBeGreaterThan(rest);
    expect(open).toBeGreaterThan(lifted);
  });

  it("has no flash: the glow and the light never pass a ceiling anywhere in the sequence", () => {
    const phases = [
      ...(["lift", "ready", "tear", "open", "hold", "rise", "turn", "done"] as const).flatMap((phase) =>
        [0, 0.25, 0.5, 0.75, 1].map((k) =>
          at(phase, k * (DURATION[phase as keyof typeof DURATION] ?? 400), k),
        ),
      ),
    ];
    for (const s of phases) {
      for (const ms of [0, 130, 260, 390]) {
        const p = poseAt(s, ms);
        expect(p.glow).toBeLessThanOrEqual(1.4);
        expect(p.beam).toBeLessThanOrEqual(0.9);
      }
    }
  });

  it("opens the mouth over the open phase and keeps it open while holding", () => {
    expect(poseAt(at("open", 0, 1), 0).mouth).toBe(0);
    expect(poseAt(at("open", DURATION.open, 1), 0).mouth).toBeCloseTo(1, 1);
    expect(poseAt(at("hold", 5000, 1), 0).mouth).toBe(1);
  });

  it("raises the slab back first: turned away from the viewer through the whole rise", () => {
    for (const k of [0, 0.3, 0.7, 1]) {
      expect(poseAt(at("rise", k * DURATION.rise, 1), 0).slabTurn).toBe(0);
    }
  });

  it("brings the slab to the Reveal's pose by the end of the rise, and turns it there", () => {
    expect(poseAt(at("rise", DURATION.rise, 1), 0).slabBlend).toBe(1);
    expect(poseAt(at("turn", 0, 1), 0).slabBlend).toBe(1);
    expect(poseAt(at("turn", DURATION.turn / 2, 1), 0).slabTurn).toBeGreaterThan(0.1);
    expect(poseAt(at("turn", DURATION.turn / 2, 1), 0).slabTurn).toBeLessThan(0.9);
  });

  it("ends face on, flat, with the reflection swept off the slab, so it equals the Reveal's picture", () => {
    const end = poseAt(at("done", 0, 1), 0);
    expect(end.slabBlend).toBe(1);
    expect(end.slabTurn).toBe(1);
    expect(end.slabDip).toBe(0);
    expect(end.sweep).toBe(1);
    expect(end.sheen).toBe(0);
  });

  it("sinks the pack beneath the slab, out of sight by the end of the rise", () => {
    expect(poseAt(at("rise", 0, 1), 0).sink).toBe(0);
    expect(poseAt(at("rise", DURATION.rise, 1), 0).sink).toBe(1);
  });

  it("sweeps one reflection across the plastic during the turn, not before", () => {
    expect(poseAt(at("rise", DURATION.rise, 1), 0).sheen).toBe(0);
    let max = 0;
    for (let k = 0; k <= 20; k++)
      max = Math.max(max, poseAt(at("turn", (k / 20) * DURATION.turn, 1), 0).sheen);
    expect(max).toBeGreaterThan(0.5);
  });
});
