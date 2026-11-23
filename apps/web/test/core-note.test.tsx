import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreNote } from "../src/components/CoreNote";

describe("the pack screen's line about Cards that cannot be borrowed against", () => {
  it("says 1 in N from the share", () => {
    expect(renderToStaticMarkup(<CoreNote share={0.96} />)).toContain(
      "About 1 in 25 pulls from this pack can be sold back but not borrowed against.",
    );
    expect(renderToStaticMarkup(<CoreNote share={0.9} />)).toContain("About 1 in 10 pulls");
  });
  it("says nothing at 100% or when the share is not known", () => {
    expect(renderToStaticMarkup(<CoreNote share={1} />)).toBe("");
    expect(renderToStaticMarkup(<CoreNote share={undefined} />)).toBe("");
  });
});
