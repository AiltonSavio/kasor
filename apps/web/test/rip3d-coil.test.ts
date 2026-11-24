import { describe, expect, it } from "vitest";
import { COIL_TIMES, coilMotion, coilSpin, packLeft, packSpin, SLAB_STARTS_MS } from "@/lib/rip3d/coil";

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

describe("the pack is consumed", () => {
  it("is whole until the ribbon grips, spins faster as it tightens, and is gone by the bloom", () => {
    expect(packLeft(800)).toBe(1);
    expect(packLeft(1700)).toBe(1);
    expect(packLeft(2450)).toBe(0);
    expect(packSpin(2200)).toBeGreaterThan(packSpin(800) * 5);
  });

  it("leaves a held beat with only the ribbon and the glow before the slab rises", () => {
    expect(SLAB_STARTS_MS).toBeGreaterThan(2450 + 300);
  });
});
