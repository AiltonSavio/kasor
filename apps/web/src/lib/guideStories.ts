import type { Limits } from "./borrow";
import type { StoryId } from "./guideState";
import { type GuideStep, guideSteps } from "./guideSteps";
import { parseRoute } from "./routes";

/** A story's steps, their numbers worked out of the Config's terms. */
export type StorySteps = (limits?: Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan">) => GuideStep[];

/** The stories written so far, by feature. Predictions and Pack Split come with ticket 104. */
export const STORIES: Partial<Record<StoryId, StorySteps>> & { borrow: StorySteps } = {
  borrow: guideSteps,
};

/** A story's steps, or Borrow's while that story is not written. */
export const storySteps = (story: StoryId): StorySteps => STORIES[story] ?? STORIES.borrow;

/** The feature a screen belongs to: a bet is a prediction, splitting a pack and a split's own screen are Pack Split. */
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

/** The story "How it works" opens on a screen: its feature's, or Borrow while that one is not written. */
export function storyForPath(path: string, written: Partial<Record<StoryId, StorySteps>> = STORIES): StoryId {
  const feature = featureAt(path);
  return written[feature] ? feature : "borrow";
}
