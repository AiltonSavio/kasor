import { describe, expect, it } from "vitest";
import { COIL_TIMES, coilMotion, coilSpin, PACK_SCALE, SLAB_STARTS_MS } from "@/lib/rip3d/coil";
import { POUCH } from "@/lib/rip3d/pouch";
import { RING } from "@/lib/rip3d/ring";

describe("the ribbon coils round the pack and ends as a crown", () => {
  it("is not there at the tear and fully there once it has swept in", () => {
    expect(coilMotion(0).alpha).toBe(0);
    expect(coilMotion(COIL_TIMES.appearTo).alpha).toBe(1);
  });

  it("tightens round the pack, winding more turns, and opens out after", () => {
    expect(coilMotion(COIL_TIMES.tightenTo).radius).toBeLessThan(coilMotion(COIL_TIMES.appearTo).radius);
    expect(coilMotion(COIL_TIMES.tightenTo).turns).toBeGreaterThan(coilMotion(COIL_TIMES.tightenFrom).turns);
    expect(coilMotion(COIL_TIMES.openTo).radius).toBeGreaterThan(coilMotion(COIL_TIMES.tightenTo).radius);
  });

  it("is a coil until the slab is on its way, and exactly the crown at the end", () => {
    expect(coilMotion(COIL_TIMES.crownFrom).crown).toBe(0);
    expect(coilMotion(COIL_TIMES.crownTo).crown).toBe(1);
    expect(coilMotion(COIL_TIMES.crownTo + 4000).crown).toBe(1);
  });

  it("spins faster as it tightens", () => {
    expect(coilSpin(COIL_TIMES.tightenTo)).toBeGreaterThan(coilSpin(COIL_TIMES.tightenFrom));
  });
});

describe("the foil folds inside the last turn", () => {
  it("keeps the fully wound tape just outside the printed foil and the pack facing the player", () => {
    for (let ms = COIL_TIMES.appearTo; ms <= COIL_TIMES.foldTo; ms += 10) {
      const m = coilMotion(ms);
      // The opaque art covers 470 of the 600 horizontal texels.
      const halfPrint = (470 / 600) * POUCH.width * PACK_SCALE * 0.5 * (1 - 0.088 * m.grip);
      expect(m.radius / halfPrint).toBeGreaterThan(1);
      expect(m.radius / halfPrint).toBeLessThan(1.25);
      expect(Math.abs(m.yaw)).toBeLessThan(0.5);
      expect(m.span).toBeCloseTo(POUCH.height * PACK_SCALE * 0.84 * (1 - m.fold), 5);
    }
  });

  it("tips once on release before settling on the crown's circular orbit", () => {
    const tuck = coilMotion(COIL_TIMES.foldTo);
    const released = coilMotion(COIL_TIMES.openTo);
    expect(tuck.depthScale).toBeLessThan(0.7);
    expect(coilMotion((COIL_TIMES.foldTo + COIL_TIMES.openTo) / 2).tiltX).toBeGreaterThan(RING.tiltX);
    expect(released.depthScale).toBe(1);
    expect(released.tiltX).toBeCloseTo(RING.tiltX);
  });

  it("closes on one continuous turn before the band releases and the slab rises", () => {
    expect(coilMotion(1200).fold).toBe(0);
    expect(coilMotion(2200).fold).toBeGreaterThan(0.15);
    expect(coilMotion(2200).fold).toBeLessThan(0.7);
    expect(coilMotion(COIL_TIMES.foldTo)).toMatchObject({ fold: 1, turns: 1, span: 0 });
    expect(coilMotion(COIL_TIMES.openTo).radius).toBeGreaterThan(coilMotion(COIL_TIMES.foldTo).radius);
    expect(SLAB_STARTS_MS - COIL_TIMES.foldTo).toBeGreaterThan(300);
  });
});
