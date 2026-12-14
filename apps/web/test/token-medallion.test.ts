import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { drawLogoDisc, drawTokenMarks } from "@/lib/packFace";
import { TOKEN_DISC, tokenFace } from "@/lib/tokenFace";
import { MEDALLION } from "@/lib/tokenMedallion";

it("cuts a logo round on the foil well, its middle square filling the disc at any size or place", () => {
  const calls: { name: string; args: unknown[] }[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_t, name: string) =>
      name === "createRadialGradient"
        ? () => ({ addColorStop: (...args: unknown[]) => calls.push({ name: "stop", args }) })
        : (...args: unknown[]) => calls.push({ name, args }),
    set: () => true,
  });
  // A wide logo: its middle square is taken, so it is not squashed.
  const logo = { naturalWidth: 300, naturalHeight: 200 } as HTMLImageElement;
  drawLogoDisc(ctx, logo, { cx: 192, cy: 260, r: 82 });
  expect(calls.find((c) => c.name === "arc")?.args.slice(0, 3)).toEqual([192, 260, 82]);
  expect(calls.filter((c) => c.name === "stop").map((c) => c.args[1])).toEqual([
    MEDALLION.well.light,
    MEDALLION.well.shade,
  ]);
  const order = calls.map((c) => c.name);
  expect(order.indexOf("clip")).toBeLessThan(order.indexOf("drawImage"));
  expect(calls.find((c) => c.name === "drawImage")?.args).toEqual([
    logo,
    50,
    0,
    200,
    200,
    110,
    178,
    164,
    164,
  ]);
  expect(order.at(-1)).toBe("restore");
});

it("leaves the well out on a token Pack, where the Pouch's own disc shows through the logo", () => {
  const names: string[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_t, name: string) => () => names.push(name),
    set: () => true,
  });
  drawLogoDisc(ctx, { naturalWidth: 200, naturalHeight: 200 } as HTMLImageElement, {
    cx: 300,
    cy: 497,
    r: 131,
    well: false,
  });
  expect(names).not.toContain("createRadialGradient");
  expect(names).not.toContain("fill");
  expect(names.indexOf("clip")).toBeLessThan(names.indexOf("drawImage"));
});

beforeAll(() => {
  vi.stubGlobal(
    "Path2D",
    class {
      constructor(readonly d: string) {}
    },
  );
});
afterAll(() => vi.unstubAllGlobals());

function recordingCanvas() {
  const calls: { name: string; args: unknown[] }[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_t, name: string) =>
      name === "measureText"
        ? () => ({ width: 100 })
        : (...args: unknown[]) => {
            calls.push({ name, args });
          },
    set: () => true,
  });
  return { ctx, calls };
}
const fonts = { serif: "serif", sans: "sans-serif" };

it("draws the opening scene's token Pack as the page does: logo in the disc, rim, plate, the Pack type", () => {
  const { ctx, calls } = recordingCanvas();
  const face = tokenFace({ price: 250, category: "One Piece", name: "Bonk" });
  const logo = { naturalWidth: 200, naturalHeight: 200 } as HTMLImageElement;
  drawTokenMarks(ctx, face, logo, fonts, 1);
  const { cx, cy, r } = TOKEN_DISC;
  expect(calls.find((c) => c.name === "drawImage")?.args).toEqual([
    logo,
    0,
    0,
    200,
    200,
    cx - r,
    cy - r,
    2 * r,
    2 * r,
  ]);
  expect(calls.filter((c) => c.name === "arc").map((c) => c.args.slice(0, 3))).toEqual([
    [cx, cy, r],
    [cx, cy, r],
  ]);
  const { plate } = face;
  expect(calls.find((c) => c.name === "roundRect")?.args).toEqual([
    -plate.w / 2,
    -plate.h / 2,
    plate.w,
    plate.h,
    plate.radius,
  ]);
  expect(calls.find((c) => c.name === "fillText")?.args).toEqual(["ONE PIECE", plate.textX, plate.cy]);
  const names = calls.map((c) => c.name);
  expect(names.filter((n) => n === "save")).toHaveLength(names.filter((n) => n === "restore").length);
});

it("leaves the disc as the Pouch draws it when the logo's host lets no canvas read it", () => {
  const { ctx, calls } = recordingCanvas();
  drawTokenMarks(ctx, tokenFace({ price: 25, category: "Pokémon", name: "Bonk" }), undefined, fonts, 1);
  const names = calls.map((c) => c.name);
  expect(names).not.toContain("drawImage");
  expect(names).not.toContain("arc");
  expect(calls.find((c) => c.name === "fillText")?.args[0]).toBe("POKÉMON");
});
