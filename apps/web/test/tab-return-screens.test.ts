import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOT_RETURNED_TO, TAB_RETURN_SCREENS, unlisted } from "../scripts/tab-return-screens.mjs";

const APP = join(__dirname, "../src/app");

describe("the tab return check's screens", () => {
  it("names every page: a new screen joins TAB_RETURN_SCREENS, or NOT_RETURNED_TO with its reason", () => {
    const { missing, gone } = unlisted(APP);
    expect(missing, "add these pages to TAB_RETURN_SCREENS in scripts/tab-return-screens.mjs").toEqual([]);
    expect(gone, "these listed pages no longer exist").toEqual([]);
  });

  it("visits the screens the Player came back to on 2026-12-13", () => {
    const visited = TAB_RETURN_SCREENS.map((s) => s.name);
    for (const name of [
      "home",
      "token page",
      "a Pack's screen",
      "checkout resume",
      "Card",
      "Your Cards",
      "creator entry",
    ])
      expect(visited).toContain(name);
  });

  it("lists a page once", () => {
    const pages = [...TAB_RETURN_SCREENS.map((s) => s.page), ...Object.keys(NOT_RETURNED_TO)];
    expect(new Set(pages).size).toBe(pages.length);
  });
});
