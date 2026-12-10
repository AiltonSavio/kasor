import { PRODUCT_NAME } from "./brand";
import { WRITTEN_STORIES } from "./guideOffer";
import type { StoryId } from "./guideState";
import type { Hidden } from "./hidden";
import { destinations } from "./navigation";
import { DEVELOPERS_CHECKOUT, TERMS, TERMS_RISKS } from "./routes";

/** Kasor's own account on X: never x.com itself. */
export const X_URL = "https://x.com/kasorapp";

export const FOOTER_INDEPENDENT = `${PRODUCT_NAME} is an independent app.`;

export type FooterItem =
  | { kind: "screen"; label: string; href: string }
  | { kind: "story"; label: string; story: StoryId }
  | { kind: "chain"; label: string };

export type FooterGroup = { id: "product" | "learn" | "network"; title: string; items: FooterItem[] };

const STORY_NAMES: Record<StoryId, string> = {
  borrow: "Borrow",
  predictions: "Predictions",
  split: "Pack Split",
};

/** One "How it works" link per story the Player can see, in the footer and on the Terms page. */
export function guideLinks(hidden: Hidden[] = []): Extract<FooterItem, { kind: "story" }>[] {
  return (Object.keys(STORY_NAMES) as StoryId[])
    .filter((story) => WRITTEN_STORIES.includes(story) && !hidden.some((h) => h === story))
    .map((story) => ({ kind: "story", label: `How it works: ${STORY_NAMES[story]}`, story }));
}

export function footerGroups({ terms, hidden = [] }: { terms: boolean; hidden?: Hidden[] }): FooterGroup[] {
  return [
    {
      id: "product",
      title: "Product",
      items: destinations(hidden).map(({ label, href }) => ({ kind: "screen", label, href })),
    },
    {
      id: "learn",
      title: "Learn",
      items: [
        ...guideLinks(hidden),
        ...(terms
          ? ([
              { kind: "screen", label: "Risks", href: TERMS_RISKS },
              { kind: "screen", label: "Terms", href: TERMS },
            ] satisfies FooterItem[])
          : []),
        { kind: "screen", label: "Developers", href: DEVELOPERS_CHECKOUT },
      ],
    },
    {
      id: "network",
      title: "Network",
      items: [{ kind: "chain", label: "Solana" }],
    },
  ];
}
