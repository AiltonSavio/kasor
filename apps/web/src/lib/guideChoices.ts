import type { StoryId } from "./guideState";
import { storySteps } from "./guideStories";
import type { Hidden } from "./hidden";
import { borrowUseWords } from "./offers";

export type GuideChoice = { story: StoryId; title: string; line: string; art: string[] };

const SLAB = "/slab-glimmer-otter.webp";

/** How it works' overview, in its order: each story's row title and the art drawn beside it. */
const ROWS: [StoryId, { title: string; art: string[] }][] = [
  ["rip", { title: "Rip a pack, get a graded Card", art: ["/guide/pack-torn.webp", SLAB] }],
  ["split", { title: "Split a pack with others", art: ["/guide/stories/split-1.webp"] }],
  ["borrow", { title: "Borrow against a Card", art: [SLAB, "/guide/seal.webp"] }],
  ["rip-again", { title: "Rip again with a Card", art: [SLAB, "/guide/pack-torn.webp"] }],
];

function firstCaption(story: StoryId): string {
  const figure = storySteps(story)()[0]?.figure;
  return figure && "caption" in figure ? figure.caption : "";
}

/**
 * The overview offers trading where Perps are available. The Predictions story stays on direct judging paths.
 */
export function guideChoices(hidden: Hidden[] = []): GuideChoice[] {
  const uses = borrowUseWords([...hidden, "predictions"]);
  return ROWS.map(([story, row]) => {
    const line =
      story === "borrow" ? `${uses.charAt(0).toUpperCase()}${uses.slice(1)} with it` : firstCaption(story);
    return { story, ...row, line };
  });
}
