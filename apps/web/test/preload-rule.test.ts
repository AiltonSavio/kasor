import { expect, it } from "vitest";
import { preloadsInView } from "../src/lib/preload";

it("preloads what is in view on a fast connection, and on a browser that does not say", () => {
  expect(preloadsInView({ effectiveType: "4g", saveData: false })).toBe(true);
  expect(preloadsInView(undefined)).toBe(true);
  expect(preloadsInView({})).toBe(true);
});

it("preloads only on a finger down when the Player saves data or the connection is slow", () => {
  expect(preloadsInView({ effectiveType: "4g", saveData: true })).toBe(false);
  for (const effectiveType of ["3g", "2g", "slow-2g"])
    expect(preloadsInView({ effectiveType, saveData: false })).toBe(false);
});
