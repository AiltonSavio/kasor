import { describe, expect, it } from "vitest";
import { cardTextureSrc, isAllowedCardImage } from "@/lib/rip3d/cardImage";
import { CAMERA, project, restingRect, slabTarget, visibleHeight } from "@/lib/rip3d/handover";

describe("the slab comes to rest exactly where the Reveal screen draws it", () => {
  const viewport = { width: 390, height: 844 };
  const rect = { left: 39, top: 54, width: 312, height: 453.5 };

  it("puts the slab's four corners on the pixels of the Reveal's slab, as the camera sees them", () => {
    const t = slabTarget(rect, viewport);
    const half = { x: t.width / 2, y: t.height / 2 };
    const topLeft = project({ x: t.x - half.x, y: t.y + half.y, z: 0 }, viewport);
    const bottomRight = project({ x: t.x + half.x, y: t.y - half.y, z: 0 }, viewport);
    expect(topLeft.x).toBeCloseTo(rect.left, 3);
    expect(topLeft.y).toBeCloseTo(rect.top, 3);
    expect(bottomRight.x).toBeCloseTo(rect.left + rect.width, 3);
    expect(bottomRight.y).toBeCloseTo(rect.top + rect.height, 3);
  });

  it("holds at the desktop size too, with the rect off centre", () => {
    const desk = { width: 1440, height: 900 };
    const r = { left: 560, top: 70, width: 320, height: 465 };
    const t = slabTarget(r, desk);
    const c = project({ x: t.x, y: t.y, z: 0 }, desk);
    expect(c.x).toBeCloseTo(r.left + r.width / 2, 3);
    expect(c.y).toBeCloseTo(r.top + r.height / 2, 3);
    expect(t.width / t.height).toBeCloseTo(r.width / r.height, 6);
  });

  it("lands whole in the window while the screen has no picture to land on", () => {
    const aspect = 0.68;
    for (const window of [
      { width: 1890, height: 908 },
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
      { width: 360, height: 640 },
    ]) {
      const card = restingRect(window, aspect);
      expect(card.top + card.height).toBeLessThan(window.height);
      expect(card.left + card.width / 2).toBeCloseTo(window.width / 2, 6);
      expect(card.width / card.height).toBeCloseTo(aspect, 6);
    }
    // A phone keeps the Card across most of its width.
    expect(restingRect(viewport, aspect).width).toBeCloseTo(312, 6);
  });

  it("makes a taller window show more of the world, in proportion", () => {
    expect(visibleHeight()).toBeCloseTo(2 * CAMERA.z * Math.tan((CAMERA.fov * Math.PI) / 360));
  });
});

describe("how the rip's texture reaches WebGL", () => {
  it("uses the app's own files as they are", () => {
    expect(cardTextureSrc("/slab-glimmer-otter.webp")).toBe("/slab-glimmer-otter.webp");
  });

  it("sends another origin's image through the app's own route", () => {
    const u = "https://dq63y5568o1bp.cloudfront.net/abc";
    expect(cardTextureSrc(u)).toBe(`/api/card-image?url=${encodeURIComponent(u)}`);
  });

  it("allows only https images from the named hosts", () => {
    expect(isAllowedCardImage("https://dq63y5568o1bp.cloudfront.net/abc")).toBe(true);
    expect(isAllowedCardImage("https://nft-dev.collectorcrypt.com/front/1")).toBe(true);
    expect(isAllowedCardImage("http://nft-dev.collectorcrypt.com/front/1")).toBe(false);
    expect(isAllowedCardImage("https://evil.example/x")).toBe(false);
    expect(isAllowedCardImage("https://collectorcrypt.com.evil.example/x")).toBe(false);
    expect(isAllowedCardImage("https://127.0.0.1/x")).toBe(false);
    expect(isAllowedCardImage("not a url")).toBe(false);
  });
});

it("keeps the image's intrinsic aspect and centre on the resized inspection screen", () => {
  for (const [view, image] of [
    [
      { width: 360, height: 640 },
      { left: 109.6, top: 12.8, width: 140.8, height: 204.8 },
    ],
    [
      { width: 390, height: 844 },
      { left: 92.97, top: 25.32, width: 204.06, height: 296.81 },
    ],
    [
      { width: 1440, height: 900 },
      { left: 248.25, top: 126, width: 351, height: 510.54 },
    ],
  ] as const) {
    const target = slabTarget(image, view);
    const centre = project({ x: target.x, y: target.y, z: 0 }, view);
    expect(centre.x).toBeCloseTo(image.left + image.width / 2, 3);
    expect(centre.y).toBeCloseTo(image.top + image.height / 2, 3);
    expect(target.width / target.height).toBeCloseTo(0.6875, 4);
  }
});
