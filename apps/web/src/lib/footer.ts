import { PRODUCT_NAME } from "./brand";
import type { Network } from "./config";
import type { StoryId } from "./guideState";
import { STORIES } from "./guideStories";
import { DESTINATIONS } from "./navigation";
import { TERMS, TERMS_RISKS } from "./routes";

/** Kasor has no X account yet (Ailton, 2026-12-02): the link opens x.com until this is its own address. */
export const X_URL = "https://x.com";

export const FOOTER_INDEPENDENT = `${PRODUCT_NAME} is an independent app.`;

/** A row of a footer group: a screen of the app, a story of "How it works", or a line of words. */
export type FooterItem =
  | { kind: "screen"; label: string; href: string }
  | { kind: "story"; label: string; story: StoryId }
  | { kind: "note"; label: string };

export type FooterGroup = { id: "product" | "learn" | "network"; title: string; items: FooterItem[] };

const STORY_NAMES: Record<StoryId, string> = {
  borrow: "Borrow",
  predictions: "Predictions",
  split: "Pack Split",
};

const NETWORK_NOTES: Record<Network, string[]> = {
  devnet: ["Solana devnet", "Test money only"],
  mainnet: ["Solana mainnet"],
};

/**
 * The footer's groups for a network. `terms` says whether the Terms page exists there (`termsAvailable`): the Risks are a
 * part of that page, so both links leave with it.
 */
export function footerGroups({ network, terms }: { network: Network; terms: boolean }): FooterGroup[] {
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
      items: NETWORK_NOTES[network].map((label) => ({ kind: "note", label })),
    },
  ];
}
