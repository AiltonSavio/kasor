import type { Limits } from "./borrow";
import { predictionSteps, splitSteps, tokenSteps } from "./featureStories";
import type { StoryId } from "./guideState";
import { type GuideStep, guideSteps, ripAgainSteps, ripSteps } from "./guideSteps";

export type StorySteps = (limits?: Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan">) => GuideStep[];

export const STORIES: Partial<Record<StoryId, StorySteps>> & { borrow: StorySteps } = {
  borrow: guideSteps,
  predictions: predictionSteps,
  split: splitSteps,
  token: tokenSteps,
  rip: ripSteps,
  "rip-again": ripAgainSteps,
};

export const storySteps = (story: StoryId): StorySteps => STORIES[story] ?? STORIES.borrow;
