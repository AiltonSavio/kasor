import { describe, expect, it } from "vitest";
import { guideSteps } from "../src/lib/guideSteps";
import { STORIES, storyForPath } from "../src/lib/guideStories";

// every feature with its story written, as ticket 104 will have it
const allWritten = { borrow: guideSteps, predictions: guideSteps, split: guideSteps };

describe("which story How it works opens (ticket 103)", () => {
  it("on a Predictions screen, the Predictions story: the list and a bet's own screen", () => {
    expect(storyForPath("/predictions", allWritten)).toBe("predictions");
    expect(storyForPath("/bets/BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z/3", allWritten)).toBe(
      "predictions",
    );
  });
  it("on a Pack Split screen, the Pack Split story: splitting a pack and a split's own screen", () => {
    expect(storyForPath("/packs/pokemon_50/split", allWritten)).toBe("split");
    expect(storyForPath("/splits/JCx9abc?from=share", allWritten)).toBe("split");
  });
  it("anywhere else, the Borrow story", () => {
    for (const path of [
      "/",
      "/packs/pokemon_50",
      "/cards",
      "/cards/abc",
      "/cards/abc/trade",
      "/terms",
      "/nowhere/at/all",
    ])
      expect(storyForPath(path, allWritten), path).toBe("borrow");
  });
  it("Borrow while a feature's story is not written yet", () => {
    expect(storyForPath("/predictions", { borrow: guideSteps })).toBe("borrow");
    expect(storyForPath("/splits/JCx9abc", { borrow: guideSteps })).toBe("borrow");
  });
  it("today's stories: Borrow is the six steps it always was", () => {
    const borrow = STORIES.borrow();
    expect(borrow).toHaveLength(6);
    expect(borrow?.[0]?.title).toBe("Rip a pack, get one Card");
    expect(borrow?.[5]?.title).toBe("If it can't be sold back");
  });
});
