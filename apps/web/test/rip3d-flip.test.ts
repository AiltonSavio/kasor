import { describe, expect, it } from "vitest";
import { flipMotion } from "@/lib/rip3d/flip";

const samples = Array.from({ length: 201 }, (_, i) => flipMotion(i / 200));

describe("the turn and the landing", () => {
  it("starts where the hover ended and ends exactly on the Reveal's slab", () => {
    expect(flipMotion(0).turn).toBe(0);
    expect(flipMotion(1)).toMatchObject({ turn: 1, crown: 1, glass: 0, shine: 0, lunge: 0 });
  });

  it("gathers before it turns: it leans back first", () => {
    expect(Math.min(...samples.map((s) => s.turn))).toBeLessThan(-0.02);
    const firstMove = samples.findIndex((s) => s.turn < -0.005);
    const firstForward = samples.findIndex((s) => s.turn > 0.1);
    expect(firstMove).toBeGreaterThanOrEqual(0);
    expect(firstMove).toBeLessThan(firstForward);
  });

  it("overshoots a little and settles back to exactly one", () => {
    const peak = Math.max(...samples.map((s) => s.turn));
    expect(peak).toBeGreaterThan(1.02);
    expect(peak).toBeLessThan(1.15);
    expect(samples.at(-1)?.turn).toBe(1);
  });

  it("sweeps a reflection through the turn, bright in the middle and gone at both ends", () => {
    expect(flipMotion(0).shine).toBe(0);
    expect(Math.max(...samples.map((s) => s.shine))).toBeGreaterThan(0.9);
    expect(flipMotion(1).shine).toBe(0);
  });

  it("brings the crown up to the top with the same motion, a beat behind the turn, passing it a little and landing on it", () => {
    expect(flipMotion(0.3).crown).toBe(0);
    expect(Math.max(...samples.map((s) => s.crown))).toBeGreaterThan(1.02);
    expect(Math.max(...samples.map((s) => s.crown))).toBeLessThan(1.15);
    expect(flipMotion(1).crown).toBe(1);
  });

  it("never jumps between frames", () => {
    for (let i = 1; i < samples.length; i++) {
      expect(Math.abs(samples[i]!.turn - samples[i - 1]!.turn)).toBeLessThan(0.08);
      expect(Math.abs(samples[i]!.crown - samples[i - 1]!.crown)).toBeLessThan(0.1);
    }
  });
});
