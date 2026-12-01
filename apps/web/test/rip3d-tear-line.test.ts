// Ticket 57, item 1 (Ailton's Seeker, 2026-11-29: "there should be a dotted line from where to swipe, like the one we have on
// matchplay"). The dotted line across the seal is drawn on the pack. While the pack is still being paid for it is dimmed (the
// picked S1 mockup, round 31) and a swipe or a tap tears nothing; once it can be torn it shows; it is gone once the tear starts.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { PACK_FOIL, POUCH } from "@/lib/rip3d/pouch";
import { beginDrag, dragTo, idleTear, letGo, stepTear, tap } from "@/lib/rip3d/tear-control";
import {
  canStartTear,
  TEAR_LINE_ENDS,
  TEAR_LINE_FADE_IN_MS,
  tearLineHint,
  tearLineOpacity,
  tearLineState,
} from "@/lib/rip3d/tear-line";

const settle = (t: ReturnType<typeof idleTear>, ms: number) => {
  let cur = t;
  for (let i = 0; i < ms; i += 16) cur = stepTear(cur, 16).tear;
  return cur;
};

describe("the dotted line's states", () => {
  it("is dimmed while the pack is being paid for", () => {
    expect(tearLineState({ tearable: false, tear: idleTear(), torn: false })).toBe("dimmed");
  });

  it("shows once the pack can be torn", () => {
    expect(tearLineState({ tearable: true, tear: idleTear(), torn: false })).toBe("shown");
  });

  it("is gone once the tear starts: a swipe begins, the seal splits, a tap tears it, or it is torn", () => {
    const swiping = beginDrag("left");
    expect(tearLineState({ tearable: true, tear: swiping, torn: false })).toBe("gone");
    const splitting = settle(dragTo(swiping, 0.2), 100);
    expect(splitting.front).toBeGreaterThan(0);
    expect(tearLineState({ tearable: true, tear: splitting, torn: false })).toBe("gone");
    expect(tearLineState({ tearable: true, tear: tap(), torn: false })).toBe("gone");
    expect(tearLineState({ tearable: true, tear: idleTear(), torn: true })).toBe("gone");
  });

  it("comes back when a short swipe lets go and the seal closes again", () => {
    const short = letGo(settle(dragTo(beginDrag("left"), 0.15), 120));
    expect(short.mode).toBe("mend");
    expect(tearLineState({ tearable: true, tear: short, torn: false })).toBe("gone");
    const closed = settle(short, 600);
    expect(closed.mode).toBe("idle");
    expect(tearLineState({ tearable: true, tear: closed, torn: false })).toBe("shown");
  });
});

describe("a tear can begin only when the pack can be torn", () => {
  it("not while it is being paid for", () => {
    expect(canStartTear(false, idleTear(), false)).toBe(false);
  });
  it("once it is paid for", () => {
    expect(canStartTear(true, idleTear(), false)).toBe(true);
  });
  it("not twice", () => {
    expect(canStartTear(true, tap(), false)).toBe(false);
    expect(canStartTear(true, idleTear(), true)).toBe(false);
  });
});

describe("the line fades in when it shows and leaves at once when the tear starts", () => {
  const run = (from: number, state: Parameters<typeof tearLineOpacity>[1], ms: number) => {
    let o = from;
    for (let i = 0; i < ms; i += 16) o = tearLineOpacity(o, state, 16);
    return o;
  };
  it("is faint while dimmed, never as strong as when it can be torn", () => {
    const dim = run(0, "dimmed", 2000);
    expect(dim).toBeGreaterThan(0.15);
    expect(dim).toBeLessThan(0.4);
    expect(run(dim, "shown", TEAR_LINE_FADE_IN_MS + 32)).toBe(1);
  });
  it("is fully there a moment after it shows, not at once", () => {
    expect(run(0, "shown", 16)).toBeLessThan(0.2);
    expect(run(0, "shown", TEAR_LINE_FADE_IN_MS + 32)).toBe(1);
  });
  it("is gone within about a tenth of a second of the tear starting", () => {
    expect(run(1, "gone", 112)).toBe(0);
  });
});

describe("the line hints which way to swipe", () => {
  it("its emphasis sweeps from the left end to the right end, then rests", () => {
    const at = [0.1, 0.4, 0.7, 1.0, 1.25].map((s) => tearLineHint(s));
    const positions = at.map((h) => h.at);
    for (let i = 1; i < 4; i++) expect(positions[i]).toBeGreaterThan(positions[i - 1] ?? 0);
    expect(positions[0]).toBeLessThan(0.2);
    expect(positions[3]).toBeGreaterThan(0.75);
    // the rest between sweeps: no emphasis anywhere
    expect(tearLineHint(1.75).strength).toBe(0);
  });
  it("a finger on the pack holds the emphasis under the finger", () => {
    const h = tearLineHint(0.5, 0.8);
    expect(h.at).toBeCloseTo(0.8);
    expect(h.strength).toBeGreaterThan(0.5);
    expect(tearLineHint(1.75, 0.3).at).toBeCloseTo(0.3);
  });
});

// Ailton, 2026-11-30: the dotted line "should be a bit bigger in width (go a bit from outside of the pack on both sides)".
describe("the dotted line's reach", () => {
  it("runs a little past the foil on both sides", () => {
    expect(TEAR_LINE_ENDS.from).toBeLessThan(PACK_FOIL.left);
    expect(TEAR_LINE_ENDS.from).toBeGreaterThan(PACK_FOIL.left - 0.08);
    expect(TEAR_LINE_ENDS.to).toBeGreaterThan(PACK_FOIL.right);
    expect(TEAR_LINE_ENDS.to).toBeLessThan(PACK_FOIL.right + 0.08);
  });

  it("knows where the foil ends: every pack's art is opaque exactly there at the seal", async () => {
    const dir = join(import.meta.dirname, "..", "public", "packs");
    const files = [
      "pack-25.webp",
      "pack-5000.webp",
      ...readdirSync(join(dir, "scene")).map((f) => join("scene", f)),
    ];
    for (const file of files) {
      const { data, info } = await sharp(join(dir, file))
        .ensureAlpha()
        .extractChannel(3)
        .raw()
        .toBuffer({ resolveWithObject: true });
      const row = Math.round((1 - POUCH.tearV) * info.height) + 15;
      const opaque = [...data.subarray(row * info.width, (row + 1) * info.width)].flatMap((a, x) =>
        a > 128 ? [x] : [],
      );
      expect((opaque[0] ?? 0) / info.width, file).toBeCloseTo(PACK_FOIL.left, 2);
      expect(((opaque.at(-1) ?? 0) + 1) / info.width, file).toBeCloseTo(PACK_FOIL.right, 2);
    }
  });
});
