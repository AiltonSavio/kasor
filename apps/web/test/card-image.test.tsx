import { isValidElement } from "react";
import { describe, expect, it } from "vitest";
import { CardImage } from "../src/components/CardImage";

describe("the slab's loading state belongs to its address", () => {
  it("keys the slab by its url, so a new url starts loading again", () => {
    const a = CardImage({ url: "https://x/a.png", name: "A" });
    const b = CardImage({ url: "https://x/b.png", name: "A" });
    expect(isValidElement(a) && isValidElement(b)).toBe(true);
    if (isValidElement(a) && isValidElement(b)) {
      expect(a.key).toBe("https://x/a.png");
      expect(b.key).toBe("https://x/b.png");
      expect(a.key).not.toBe(b.key);
    }
  });
  it("shows the empty slab, not an image, without a url", () => {
    const empty = CardImage({ name: "A" });
    expect(isValidElement(empty) && empty.key).toBeFalsy();
  });
});
