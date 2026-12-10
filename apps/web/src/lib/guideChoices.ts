import type { StoryId } from "./guideState";
import { storySteps } from "./guideStories";
import type { Hidden } from "./hidden";
import { ticketKinds } from "./offers";

export type GuideChoice = { story: StoryId; title: string; line: string; art: string[] };

const SLAB = "/slab-glimmer-otter.webp";

/** How it works' overview, in its order: each story's row title and the art drawn beside it. */
const ROWS: [StoryId, { title: string; art: string[] }][] = [
  ["rip", { title: "Rip a pack, get a graded Card", art: ["/guide/pack-torn.webp", SLAB] }],
  ["split", { title: "Split a pack with others", art: ["/guide/stories/split-1.webp"] }],
  ["borrow", { title: "Borrow against a Card", art: [SLAB, "/guide/seal.webp"] }],
  ["predictions", { title: "Bet on predictions", art: ["/guide/stories/predictions-1.webp"] }],
];

const KIND_WORDS = { perps: "Trade", predictions: "bet" } as const;

function firstCaption(story: StoryId): string {
  const figure = storySteps(story)()[0]?.figure;
  return figure && "caption" in figure ? figure.caption : "";
}

/**
 * One row per story the Player can see. Borrow's row follows the Card's own offer: it names the kinds left to trade,
 * and goes where none is left, as the Card then offers no Borrow.
 */
export function guideChoices(hidden: Hidden[] = []): GuideChoice[] {
  const kinds = ticketKinds(hidden);
  return ROWS.filter(
    ([story]) => !hidden.some((h) => h === story) && (story !== "borrow" || kinds.length > 0),
  ).map(([story, row]) => {
    const words = kinds.map((k) => KIND_WORDS[k]).join(" or ");
    const line =
      story === "borrow" ? `${words.charAt(0).toUpperCase()}${words.slice(1)} with it` : firstCaption(story);
    return { story, ...row, line };
  });
}
