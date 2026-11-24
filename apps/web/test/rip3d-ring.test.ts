import { describe, expect, it } from "vitest";
import { bandHeight, RING, RING_PERIOD_S, ringAngle, ringText } from "@/lib/rip3d/ring";

describe("the ticker ring", () => {
  it("is slightly tilted and sits below the slab's label, so it never lies flat across the face", () => {
    expect(RING.tiltX).toBeGreaterThan(0.2);
    expect(RING.tiltX).toBeLessThan(0.6);
    expect(RING.centreY).toBeGreaterThan(0.45);
  });

  it("keeps its nearest arc clear of the slab's bottom, where the price badge and the name begin", () => {
    // The front arc hangs this far below the ring's centre, in slab widths; the slab is about 1.45 widths tall.
    const frontArcBelowCentre = RING.radius * Math.sin(RING.tiltX);
    const slabHeight = 1.45;
    const frontArcFromTop = RING.centreY * slabHeight + frontArcBelowCentre + bandHeight(30) / 2;
    expect(frontArcFromTop).toBeLessThan(slabHeight * 0.85);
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

  it("carries the prices the page has (today's static line)", () => {
    expect(ringText()).toContain("BTC");
  });
});
