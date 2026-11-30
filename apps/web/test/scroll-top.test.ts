import { describe, expect, it, vi } from "vitest";
import { scrollToTop, shouldScrollTop } from "@/lib/scrollTop";

const win = (reduced: boolean) => ({
  scrollTo: vi.fn(),
  matchMedia: vi.fn(() => ({ matches: reduced })) as unknown as Window["matchMedia"],
});

describe("scrollToTop", () => {
  it("glides to the top by default", () => {
    const w = win(false);
    scrollToTop(w);
    expect(w.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "smooth" });
  });
  it("jumps under reduced motion", () => {
    const w = win(true);
    scrollToTop(w);
    expect(w.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
  });
});

describe("shouldScrollTop", () => {
  it("does not scroll on the first load, so Back keeps the browser's restored offset", () => {
    expect(shouldScrollTop(undefined, "open")).toBe(false);
  });
  it("scrolls when one loaded screen changes to another", () => {
    expect(shouldScrollTop("open", "closed")).toBe(true);
  });
  it("does not scroll when the screen stays the same or is not loaded", () => {
    expect(shouldScrollTop("open", "open")).toBe(false);
    expect(shouldScrollTop("open", undefined)).toBe(false);
  });
});
