import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("the ticker ring's pose", () => {
  it("does not depend on where the slab is in the window", () => {
    expect(read("../src/components/TickerRing.tsx")).not.toMatch(/innerHeight|innerWidth|--po/);
    const css = read("../src/app/globals.css");
    expect(css).not.toContain("--po");
    expect(css).toMatch(/\.has-ring[\s\S]*?perspective-origin:\s*50% 50%/);
  });
});
