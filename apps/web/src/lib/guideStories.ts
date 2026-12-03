import type { Limits } from "./borrow";
import { predictionSteps, splitSteps } from "./featureStories";
import type { StoryId } from "./guideState";
import { type GuideStep, guideSteps } from "./guideSteps";
import { parseRoute } from "./routes";

export type StorySteps = (limits?: Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan">) => GuideStep[];

export const STORIES: Partial<Record<StoryId, StorySteps>> & { borrow: StorySteps } = {
  borrow: guideSteps,
  predictions: predictionSteps,
  split: splitSteps,
};

export const storySteps = (story: StoryId): StorySteps => STORIES[story] ?? STORIES.borrow;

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

export function storyForPath(path: string, written: Partial<Record<StoryId, StorySteps>> = STORIES): StoryId {
  const feature = featureAt(path);
  return written[feature] ? feature : "borrow";
}

export function storyToOffer(path: string, seen: (story: StoryId) => boolean): StoryId | undefined {
  const story = storyForPath(path);
  return story !== "borrow" && !seen(story) ? story : undefined;
}
