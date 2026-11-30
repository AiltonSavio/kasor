// Ticket 57, item 3: the pack arrives from the carousel in one continuous move, with no cut from the small pack to the big one.
// The flat pack that stands in until the 3D scene is up is drawn exactly where the 3D pack rests, so the swap is not a jump,
// and it travels there from the pack the Player pressed.
import { describe, expect, it } from "vitest";
import { project } from "@/lib/rip3d/handover";
import { foilGlint, idleMotion } from "@/lib/rip3d/idle";
import { POUCH } from "@/lib/rip3d/pouch";
import {
  arrivalFrom,
  PACK_REST,
  packPlace,
  reflectionOf,
  ripStage,
  STAGE_ARTS,
  stageArt,
  stillPlace,
} from "@/lib/rip3d/stage";

const PHONES = [
  { width: 400, height: 717 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
];

describe("the flat pack stands exactly where the 3D pack rests", () => {
  for (const view of PHONES) {
    it(`at ${view.width}x${view.height}`, () => {
      const half = { x: (POUCH.width / 2) * PACK_REST.scale, y: (POUCH.height / 2) * PACK_REST.scale };
      const topLeft = project({ x: -half.x, y: PACK_REST.y + half.y, z: 0 }, view);
      const bottomRight = project({ x: half.x, y: PACK_REST.y - half.y, z: 0 }, view);
      const place = packPlace(view);
      expect(place.left).toBeCloseTo(topLeft.x, 3);
      expect(place.top).toBeCloseTo(topLeft.y, 3);
      expect(place.width).toBeCloseTo(bottomRight.x - topLeft.x, 3);
      expect(place.height).toBeCloseTo(bottomRight.y - topLeft.y, 3);
    });
  }
});

describe("the still pack (reduced motion) leaves room for its Open button", () => {
  for (const view of PHONES) {
    it(`at ${view.width}x${view.height}`, () => {
      const place = stillPlace(view);
      expect(place.top).toBeGreaterThan(view.height * 0.18);
      expect(place.top + place.height).toBeLessThan(view.height - 110);
      expect(place.left).toBeGreaterThanOrEqual(16);
      expect(place.height / place.width).toBeCloseTo(1000 / 600, 3);
    });
  }
});

describe("the move from the carousel", () => {
  it("starts on the pack the Player pressed and ends on the rip's pack", () => {
    const to = { left: 68, top: 247, width: 265, height: 441 };
    const from = { left: 120, top: 180, width: 160, height: 266 };
    const m = arrivalFrom(from, to);
    // the transform puts the rip's pack (origin at its top left) exactly over the pressed one
    expect(to.left + m.dx).toBeCloseTo(from.left);
    expect(to.top + m.dy).toBeCloseTo(from.top);
    expect(to.width * m.scale).toBeCloseTo(from.width);
  });
});

describe("what the rip shows while the pack arrives and is paid for", () => {
  it("keeps the flat pack until it has arrived, even when the 3D scene is up sooner", () => {
    expect(ripStage({ mode: "3d", sceneReady: true, arrived: false, hinting: true })).toMatchObject({
      flatPack: true,
      scene: false,
      hint: false,
    });
  });
  it("asks for the tear only once the pack is paid for", () => {
    expect(
      ripStage({ mode: "3d", sceneReady: true, arrived: true, hinting: true, paying: true }),
    ).toMatchObject({ flatPack: false, scene: true, hint: false, tearable: false });
    expect(
      ripStage({ mode: "3d", sceneReady: true, arrived: true, hinting: true, paying: false }),
    ).toMatchObject({ flatPack: false, scene: true, hint: true, tearable: true });
  });
});

describe("the pack is alive while it waits", () => {
  const sample = (awake: number, calm: number) =>
    Array.from({ length: 400 }, (_, i) => idleMotion(i * 0.05, awake, calm));
  const span = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  it("floats and turns slightly", () => {
    const m = sample(1, 0);
    expect(span(m.map((x) => x.rotY))).toBeGreaterThan(0.25);
    expect(span(m.map((x) => x.rotY))).toBeLessThan(0.6);
    expect(span(m.map((x) => x.y))).toBeGreaterThan(0.05);
  });
  it("stands at rest on its first frame, where the flat pack was", () => {
    expect(idleMotion(3.7, 0, 0)).toEqual({ y: 0, rotX: 0, rotY: 0 });
  });
  it("calms under the finger, so the tear is steady", () => {
    const calm = sample(1, 1);
    expect(span(calm.map((x) => x.rotY))).toBeLessThan(span(sample(1, 0).map((x) => x.rotY)) * 0.3);
  });
});

describe("the foil catches the light while the pack waits", () => {
  it("a band of light crosses the foil once in a while, and the foil is plain between", () => {
    const at = Array.from({ length: 210 }, (_, i) => foilGlint(i * 0.02)); // one cycle
    const lit = at.filter((g) => g.strength > 0.05);
    expect(lit.length).toBeGreaterThan(20); // about a second of it
    expect(lit.length).toBeLessThan(at.length / 2);
    // it travels across the pack, top left to bottom right
    const first = lit[0]?.at ?? 0;
    const last = lit[lit.length - 1]?.at ?? 0;
    expect(Math.min(first, last)).toBeLessThan(0.1);
    expect(Math.max(first, last)).toBeGreaterThan(0.9);
  });
  it("never brighter than a sheen", () => {
    for (let s = 0; s < 12; s += 0.01) expect(foilGlint(s).strength).toBeLessThanOrEqual(0.2);
  });
});

describe("the picked stage (round 31, S1): the pack stands over a polished floor", () => {
  for (const view of PHONES) {
    it(`leaves the floor under the pack for its reflection and the progress line at ${view.width}x${view.height}`, () => {
      const place = packPlace(view);
      expect(place.top).toBeGreaterThan(view.height * 0.2);
      expect(place.top + place.height).toBeLessThan(view.height * 0.82);
    });
  }
  it("its reflection mirrors the pack: it moves down as the pack floats up, and narrows as the pack turns", () => {
    const view = { width: 400, height: 850 };
    const r = reflectionOf({ y: 0.04, rotY: 0.3 }, view);
    const still = reflectionOf({ y: 0, rotY: 0 }, view);
    expect(still).toEqual({ dy: 0, scaleX: 1 });
    expect(r.dy).toBeGreaterThan(5);
    expect(r.scaleX).toBeCloseTo(Math.cos(0.3), 5);
  });
});

/** The art's rectangle covers the whole view: no edge of the picture and no ground shows anywhere. */
function expectCovers(
  art: { left: number; top: number; width: number; height: number },
  view: { width: number; height: number },
) {
  expect(art.left).toBeLessThanOrEqual(0);
  expect(art.top).toBeLessThanOrEqual(0);
  expect(art.left + art.width).toBeGreaterThanOrEqual(view.width);
  expect(art.top + art.height).toBeGreaterThanOrEqual(view.height);
}

/** Where the door's ring is drawn on screen, and how big. */
function ringOnScreen(art: ReturnType<typeof stageArt>) {
  const a = STAGE_ARTS[art.art];
  return { x: art.left + a.ringX * art.width, y: art.top + a.ringY * art.height, d: a.ringD * art.height };
}

describe("a phone gets the portrait vault door, covering the view", () => {
  for (const view of PHONES) {
    it(`covers the screen and stands its ring's centre above the pack's at ${view.width}x${view.height}`, () => {
      const art = stageArt(view);
      expect(art.art).toBe("portrait");
      expectCovers(art, view);
      expect(art.width / art.height).toBeCloseTo(STAGE_ARTS.portrait.width / STAGE_ARTS.portrait.height, 5);
      const place = packPlace(view);
      const packY = place.top + place.height / 2;
      const ring = ringOnScreen(art);
      expect(ring.y).toBeLessThan(packY);
      expect(packY - ring.y).toBeLessThan(view.height * 0.2);
    });
  }
});

const WIDE = [
  { width: 1440, height: 900 },
  { width: 1512, height: 725 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1080 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
];

describe("a wide window gets the wide vault art, covering the window, never framed", () => {
  for (const view of WIDE) {
    it(`at ${view.width}x${view.height}`, () => {
      const art = stageArt(view);
      expect(art.art).toBe("wide");
      expectCovers(art, view);
      expect(art.width / art.height).toBeCloseTo(STAGE_ARTS.wide.width / STAGE_ARTS.wide.height, 5);
      const ring = ringOnScreen(art);
      expect(ring.x).toBeCloseTo(view.width / 2, 0);
      const place = packPlace(view);
      const packY = place.top + place.height / 2;
      expect(ring.y).toBeLessThan(packY);
      expect(packY - ring.y).toBeLessThan(view.height * 0.2);
    });
  }
});

describe("resizing across the switch between the two arts does not move the door", () => {
  for (const height of [640, 900, 1200]) {
    it(`at a window ${height} px tall`, () => {
      let width = 300;
      while (stageArt({ width: width + 1, height }).art === "portrait") width++;
      const before = stageArt({ width, height });
      const after = stageArt({ width: width + 1, height });
      expect(before.art).toBe("portrait");
      expect(after.art).toBe("wide");
      const a = ringOnScreen(before);
      const b = ringOnScreen(after);
      expect(Math.abs(b.d - a.d) / a.d).toBeLessThan(0.02);
      expect(Math.abs(b.x - a.x)).toBeLessThan(2);
      expect(Math.abs(b.y - a.y)).toBeLessThan(height * 0.01);
    });
  }
});
