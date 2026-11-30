import { describe, expect, it, vi } from "vitest";
import { scrollToTop } from "@/lib/scrollTop";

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
