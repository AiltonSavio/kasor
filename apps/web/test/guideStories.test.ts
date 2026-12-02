import { describe, expect, it } from "vitest";
import { guideSteps } from "../src/lib/guideSteps";
import { STORIES, storyForPath, storyToOffer } from "../src/lib/guideStories";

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
  it("with today's stories, Predictions and Pack Split screens open their own (ticket 104)", () => {
    expect(storyForPath("/predictions")).toBe("predictions");
    expect(storyForPath("/packs/pokemon_50/split")).toBe("split");
    expect(storyForPath("/cards")).toBe("borrow");
  });
  it("today's stories: Borrow is the six steps it always was", () => {
    const borrow = STORIES.borrow();
    expect(borrow).toHaveLength(6);
    expect(borrow?.[0]?.title).toBe("Rip a pack, get one Card");
    expect(borrow?.[5]?.title).toBe("If it can't be sold back");
  });
});

describe("the story offered the first time a feature is opened (ticket 104)", () => {
  const none = () => false;
  it("Predictions on the Predictions list or a bet's screen, until it has been seen", () => {
    expect(storyToOffer("/predictions", none)).toBe("predictions");
    expect(storyToOffer("/bets/BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z/3", none)).toBe("predictions");
    expect(storyToOffer("/predictions", (s) => s === "predictions")).toBeUndefined();
  });
  it("Pack Split on splitting a pack or a split's own screen, until it has been seen", () => {
    expect(storyToOffer("/packs/pokemon_50/split", none)).toBe("split");
    expect(storyToOffer("/splits/JCx9abc", none)).toBe("split");
    expect(storyToOffer("/splits/JCx9abc", (s) => s === "split")).toBeUndefined();
    expect(storyToOffer("/splits/JCx9abc", (s) => s === "predictions")).toBe("split");
  });
  it("never Borrow on opening a screen: Borrow is offered before the first purchase", () => {
    for (const path of ["/", "/packs/pokemon_50", "/cards", "/cards/abc", "/terms"])
      expect(storyToOffer(path, none), path).toBeUndefined();
  });
});
