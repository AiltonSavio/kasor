import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("the ticker ring's pose", () => {
  it("does not depend on where the slab is in the window", () => {
    // The vanishing point once came from the slab's position in the window, measured at mount, so the ring read as an
    // ellipse or a flat strip depending on the scroll. It is now a fixed point of the slab.
    expect(read("../src/components/TickerRing.tsx")).not.toMatch(/innerHeight|innerWidth|--po/);
    const css = read("../src/app/globals.css");
    expect(css).not.toContain("--po");
    expect(css).toMatch(/\.has-ring[\s\S]*?perspective-origin:\s*50% 50%/);
  });
});
