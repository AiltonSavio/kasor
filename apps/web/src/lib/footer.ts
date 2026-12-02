import { PRODUCT_NAME } from "./brand";
import type { StoryId } from "./guideState";
import { STORIES } from "./guideStories";
import { DESTINATIONS } from "./navigation";
import { TERMS, TERMS_RISKS } from "./routes";

/** Where the footer's X mark goes: x.com itself, as Kasor has no account (Ailton, 2026-12-02). An account's address goes here. */
export const X_URL = "https://x.com";

export const FOOTER_INDEPENDENT = `${PRODUCT_NAME} is an independent app.`;

/** A row of a footer group: a screen of the app, a story of "How it works", or the logo of the chain the app runs on. */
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

/**
 * The footer's groups. `terms` says whether the Terms page exists on this network (`termsAvailable`): the Risks are a part
 * of that page, so both links leave with it. The Network group is Solana's logo alone, the same on devnet and mainnet
 * (Ailton, 2026-12-02).
 */
export function footerGroups({ terms }: { terms: boolean }): FooterGroup[] {
  const stories = (Object.keys(STORY_NAMES) as StoryId[]).filter((story) => STORIES[story]);
  return [
    {
      id: "product",
      title: "Product",
      items: DESTINATIONS.map(({ label, href }) => ({ kind: "screen", label, href })),
    },
    {
      id: "learn",
      title: "Learn",
      items: [
        ...stories.map(
          (story): FooterItem => ({ kind: "story", label: `How it works: ${STORY_NAMES[story]}`, story }),
        ),
        ...(terms
          ? ([
              { kind: "screen", label: "Risks", href: TERMS_RISKS },
              { kind: "screen", label: "Terms", href: TERMS },
            ] satisfies FooterItem[])
          : []),
      ],
    },
    {
      id: "network",
      title: "Network",
      items: [{ kind: "chain", label: "Solana" }],
    },
  ];
}
