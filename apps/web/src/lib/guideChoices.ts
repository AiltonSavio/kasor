import type { StoryId } from "./guideState";
import { tornPackArt } from "./guideSteps";
import { storySteps } from "./guideStories";
import type { Hidden } from "./hidden";
import { borrowUseWords } from "./offers";
import { SAMPLE_CARD } from "./sampleCard";
import { actionsOff, type CreatorActions } from "./tokenPack/community";

export type GuideChoice = { story: StoryId; title: string; line: string; art: string[] };

/** What the page on screen offers beside Rip, in a creator's own switches; with none said, it offers only Rip. */
export type GuideOffers = CreatorActions;
export const ONLY_RIP: GuideOffers = actionsOff;

const SLAB = SAMPLE_CARD.imageUrl;

/** How it works' overview, in its order: each story's row title, the art drawn beside it, and what must be offered. */
const ROWS: { story: StoryId; title: string; art: string[]; needs?: keyof GuideOffers }[] = [
  { story: "token", title: "Packs for your token", art: ["/guide/stories/token-1.webp"] },
  { story: "rip", title: "Rip a pack, get a graded Card", art: [tornPackArt(50), SLAB] },
  { story: "split", title: "Split a pack with others", art: ["/guide/stories/split-1.webp"], needs: "split" },
  { story: "borrow", title: "Borrow against a Card", art: [SLAB, "/guide/seal.webp"], needs: "borrow" },
  {
    story: "rip-again",
    title: "Rip again with a Card",
    art: [SLAB, tornPackArt(25)],
    needs: "ripAgain",
  },
];

function firstCaption(story: StoryId): string {
  const figure = storySteps(story)()[0]?.figure;
  return figure && "caption" in figure ? figure.caption : "";
}

/** The stories for what the page offers: the token story and Rip always, the rest only where the page has them on. */
export function guideChoices(hidden: Hidden[] = [], offers: GuideOffers = ONLY_RIP): GuideChoice[] {
  const uses = borrowUseWords(hidden);
  return ROWS.filter(
    ({ needs }) => !needs || (offers[needs] && !hidden.includes(needs === "ripAgain" ? "borrow" : needs)),
  ).map(({ story, title, art }) => {
    const line =
      story === "borrow" ? `${uses.charAt(0).toUpperCase()}${uses.slice(1)} with it` : firstCaption(story);
    return { story, title, art, line };
  });
}
