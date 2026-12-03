import { describe, expect, it } from "vitest";
import { STORIES_SEEN } from "../scripts/cdp.mjs";
import { guideSeenKey, type StoryId } from "../src/lib/guideState";
import { STORIES } from "../src/lib/guideStories";

describe("the browser scripts' STORIES_SEEN", () => {
  it.each(Object.keys(STORIES) as StoryId[])("marks the %s story seen", (story) => {
    const store = new Map<string, string>();
    new Function("localStorage", STORIES_SEEN)({ setItem: (k: string, v: string) => store.set(k, v) });
    expect(store.get(guideSeenKey(story))).toBe("1");
  });
});
