import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRAND_FILES,
  SEAL_K,
  SEAL_KNOCKOUT,
  SEAL_SCALLOPS,
  SEAL_VIEW,
  scallopPath,
  sealSvg,
} from "../src/lib/seal";

const numbers = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("the Kasor seal", () => {
  it("has an edge of n equal scallops, closed, inside the view", () => {
    for (const n of [14, 16, 18]) {
      const d = scallopPath(n);
      expect(d.match(/A/g)).toHaveLength(n);
      expect(d.endsWith("Z")).toBe(true);
    }
    for (const v of numbers(scallopPath())) expect(v).toBeGreaterThanOrEqual(0);
    expect(scallopPath().match(/A/g)).toHaveLength(SEAL_SCALLOPS);
  });

  it("keeps the K well inside the scallops", () => {
    // the K's outline is absolute M, L, Q, H and V commands: every point it reaches stays clear of the edge
    let x = 0;
    let y = 0;
    for (const [, cmd, args] of SEAL_K.matchAll(/([MLQHVZ])([^MLQHVZ]*)/g)) {
      const v = numbers(args ?? "");
      const points: [number, number][] = [];
      if (cmd === "H") points.push([v[0] ?? x, y]);
      else if (cmd === "V") points.push([x, v[0] ?? y]);
      else for (let i = 0; i + 1 < v.length; i += 2) points.push([v[i] ?? x, v[i + 1] ?? y]);
      for (const [px, py] of points) {
        expect(Math.hypot(px - SEAL_VIEW / 2, py - SEAL_VIEW / 2)).toBeLessThan(26);
        x = px;
        y = py;
      }
    }
  });

  it("knocks the K out of the one-colour seal with one even-odd path", () => {
    expect(SEAL_KNOCKOUT.startsWith(scallopPath())).toBe(true);
    expect(sealSvg("#C9A55C")).toContain('fill-rule="evenodd"');
    expect(sealSvg("#C9A55C", "#1A1409")).not.toContain("evenodd");
  });

  it("matches the files on disk, so the icons cannot drift from the geometry (run scripts/brand-seal.ts)", () => {
    for (const [path, svg] of Object.entries(BRAND_FILES)) {
      expect(readFileSync(join(__dirname, "..", path), "utf8"), path).toBe(svg);
    }
  });

  it("is a small, tidy SVG", () => {
    const icon = BRAND_FILES["src/app/icon.svg"] ?? "";
    expect(icon.length).toBeLessThan(4000);
    expect(icon).toMatch(/viewBox="0 0 64 64"/);
    expect(icon).not.toMatch(/inkscape|sodipodi|<metadata|<style/);
  });
});
