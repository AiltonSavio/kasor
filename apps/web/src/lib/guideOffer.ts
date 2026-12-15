import type { StoryId } from "./guideState";
import { parseRoute } from "./routes";

/**
 * The stories that have steps (their steps live in `guideStories`, loaded with the story). Kept as names so the
 * offer on arrival does not load every story's steps; a test keeps it equal to `STORIES`.
 */
export const WRITTEN_STORIES: readonly StoryId[] = [
  "token",
  "borrow",
  "predictions",
  "split",
  "rip",
  "rip-again",
];

function featureAt(path: string): StoryId {
  switch (parseRoute(path).name) {
    case "predictions":
    case "bet":
      return "predictions";
    case "split":
    case "split-pack":
      return "split";
    default:
      return "borrow";
  }
}

export function storyForPath(path: string, written: readonly StoryId[] = WRITTEN_STORIES): StoryId {
  const feature = featureAt(path);
  return written.includes(feature) ? feature : "borrow";
}

export function storyToOffer(path: string, seen: (story: StoryId) => boolean): StoryId | undefined {
  const story = storyForPath(path);
  return story !== "borrow" && !seen(story) ? story : undefined;
}
