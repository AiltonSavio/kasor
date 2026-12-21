import { networkHides } from "../hidden";

type Finish = "Foil" | "Poster" | "Classic";
export const layouts = ["Default", "Gallery", "Compare", "Showcase"] as const;
export type Layout = (typeof layouts)[number];
export type CreatorActions = { split: boolean; borrow: boolean; ripAgain: boolean };
export const actionsOff: CreatorActions = { split: false, borrow: false, ripAgain: false };
export type Draft = {
  actions?: CreatorActions;
  layout?: Layout;
  /** Older editors recorded tick order, while buyers saw catalogue order. */
  arranged?: true;
  mint: string;
  title: string;
  intro: string;
  social: string;
  logo: string;
  wrapper: string;
  background: string;
  color: string;
  ground: string;
  finish: Finish;
  packs: string[];
  prefer: string;
};
export type Published = { id: string; revision: number; draft: Draft };
export type Owned = Published & { live: boolean };
/**
 * A published page's token that no swap route sells for USDC at its cheapest Pack's price (`price`, dollars), since
 * `since` (ms); `reason` is the swap's refusal, in the words a buyer is shown.
 */
export type Unpayable = { since: number; price: number; reason: string };
export type Source = "page" | "button";
export type Totals = {
  source: Source | "all";
  visits: number;
  buyers: number;
  packs: number;
  keeps: number;
  converted: number;
  volume: string;
  sales: string;
  /** The owner's share of the Pack Fee on packs from the page: part for each pack, part for each Card sold. */
  earned: string;
  spent: string;
  units: string;
  decimals: number;
};
export const communityPath = (id: string) => `/token-pack/${id}`;
export const pageApi = "/api/checkout/pages";

export const suggestedPayment = (prefer: string) => (prefer ? "Community token where supported" : "USDC");
export const supportsTokenSplit = (network: import("../config").Network) => !networkHides(network, "split");
export type SplitContext = {
  network: import("../config").Network;
  mint: string;
  page: string;
  revision: number;
  source: Source;
};

export function studioDraft(input: Draft, stored?: Draft): Draft {
  if (!stored) return input;
  const { color, social, packs } = input;
  return {
    ...stored,
    color,
    social,
    packs,
    layout: input.layout ?? stored.layout,
    ...(input.arranged === true && { arranged: true }),
  };
}

export function pageLayout(value: unknown): Layout {
  return layouts.find((layout) => layout === value) ?? "Default";
}

export function orderedPacks<T extends { code: string }>(packs: T[], codes: string[]) {
  const byCode = new Map(packs.map((p) => [p.code, p]));
  return [...new Set(codes)].flatMap((code) => byCode.get(code) ?? []);
}

/**
 * The Packs a page sells: its owner's choice of the Packs on sale, or every Pack on sale once none of that choice is,
 * as on a token with no page.
 */
export function pagePacks<T extends { code: string }>(
  catalogue: T[],
  draft: Pick<Draft, "packs" | "arranged">,
) {
  const offered = new Set(draft.packs);
  const own =
    draft.arranged === true
      ? orderedPacks(catalogue, draft.packs)
      : catalogue.filter((pack) => offered.has(pack.code));
  return own.length ? own : catalogue;
}

export const splitDesign = (page: Published) => `${page.id}.${page.revision}`;

/** A Split link must still name the published design that offered this Pack. */
export function allowsPackSplit(
  network: SplitContext["network"],
  page: Published,
  code: string,
  query: { token?: unknown; design?: unknown; source?: unknown },
): query is { token: string; design: string; source: Source } {
  return (
    supportsTokenSplit(network) &&
    page.draft.mint === query.token &&
    !!page.draft.actions?.split &&
    page.draft.packs.includes(code) &&
    query.design === splitDesign(page) &&
    (query.source === "button" || query.source === "page")
  );
}
