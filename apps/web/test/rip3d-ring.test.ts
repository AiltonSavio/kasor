import { describe, expect, it } from "vitest";
import { bandHeight, RING, RING_PERIOD_S, ringAngle } from "@/lib/rip3d/ring";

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
