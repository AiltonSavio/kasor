import { describe, expect, it } from "vitest";
import { bandHeight, LEVELS, RING, RING_PERIOD_S, ringAngle, slabOrbit } from "@/lib/rip3d/ring";

describe("the ticker ring", () => {
  it("is a crown round the top of the slab: a slight tilt, centred above the top edge", () => {
    expect(RING.tiltX).toBeGreaterThan(0.1);
    expect(RING.tiltX).toBeLessThan(0.35);
    expect(RING.centreY).toBeLessThan(0);
  });

  it("keeps its nearest arc off the card's art, the badge and the name", () => {
    // In slab widths; the slab is about 1.45 widths tall and its art starts about a fifth of the way down.
    const slabHeight = 1.45;
    const nearArcBottom = RING.centreY * slabHeight + RING.radius * Math.sin(RING.tiltX) + bandHeight(32) / 2;
    expect(nearArcBottom).toBeLessThan(slabHeight * 0.15);
  });

  it("keeps its farthest arc above the top of the stage's room", () => {
    const slabHeight = 1.45;
    const farArcTop = RING.centreY * slabHeight - RING.radius * Math.sin(RING.tiltX) - bandHeight(32) / 2;
    // The Reveal leaves this much room above the slab, in slab widths (96 px on a 312 px slab).
    expect(-farArcTop).toBeLessThan(96 / 312);
  });

  it("carries letters that stay readable: the band is tall enough for the lettering at its length", () => {
    // a tape 30 times wider than tall, once round: the band is about 0.13 slab widths high, 40 px on a 312 px slab
    expect(bandHeight(30) * 312).toBeGreaterThan(30);
    expect(bandHeight(30) * 312).toBeLessThan(60);
  });

  it("turns at a steady rate, one lap in its period, on a clock the rip and the Reveal share", () => {
    expect(ringAngle(0)).toBe(0);
    expect(ringAngle(1000)).toBeCloseTo(RING.speed);
    expect(ringAngle(RING_PERIOD_S * 1000 + 40)).toBeCloseTo(ringAngle(40), 6);
  });
});

it("circles the rising slab level and clean, climbs one step with each detail, and crowns it at the turn", () => {
  expect(slabOrbit("burst", 1).sweep).toBe(0);
  expect(slabOrbit("rise", 0).sweep).toBe(0);
  expect(slabOrbit("rise", 0.8).sweep).toBeGreaterThan(0.25);
  expect(slabOrbit("details", 0.8).sweep).toBe(1);
  expect(slabOrbit("details", 0.5, 4500, 3).span).toBe(0);
  const at = (e: number) => slabOrbit("details", 0.5, e, 3).centreY;
  expect(at(3900 + 100)).toBe(LEVELS[0]);
  expect(at(3900 + 1200 + 600)).toBe(LEVELS[1]);
  expect(at(3900 + 2400 + 600)).toBe(LEVELS[2]);
  // it moves between levels, never jumps
  expect(at(3900 + 1200 + 200)).toBeLessThan(LEVELS[0]);
  expect(at(3900 + 1200 + 200)).toBeGreaterThan(LEVELS[1]);
  expect(slabOrbit("flip", 1, 7000, 3).centreY).toBeCloseTo(RING.centreY, 9);
  expect(slabOrbit("done", 1).centreY).toBeCloseTo(RING.centreY, 9);
});

it("keeps every level clear of the emblem in the middle of the slab", () => {
  const slabHeight = 1.45;
  for (const level of LEVELS) {
    const nearArc = level * slabHeight + RING.radius * Math.sin(RING.tiltX) + bandHeight(32) / 2;
    const farArc = level * slabHeight - RING.radius * Math.sin(RING.tiltX) - bandHeight(32) / 2;
    const emblem = [0.38 * slabHeight, 0.68 * slabHeight];
    expect(nearArc < emblem[0]! || farArc > emblem[1]!).toBe(true);
  }
});
