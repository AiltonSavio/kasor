import type { PreviewToken } from "@/lib/linkPreview";
import type { Pack } from "@/lib/packs";
import type { Published } from "@/lib/tokenPack/community";

/** What a shared token link shows, read once and drawn separately: the words and the picture both start here. */
export type PreviewFacts = {
  mint: string;
  /** Undefined when the token could not be read: the preview then says so in words that stay true. */
  token?: PreviewToken;
  /** The owner's published page; its revision versions the picture's address, its colour is the page's look. */
  page?: { id: string; revision: number; title: string; color: string };
  /** The Pack the picture draws: the linked one when the page sells it, else the page's first. */
  pack?: { code: string; name: string; price: number; category: string; label: string };
  /** The link named a Pack the page sells, so the words may name it too. */
  linked: boolean;
  /** Something the preview should show could not be read (the token, or the Packs on sale): what is drawn must not be kept. */
  degraded: boolean;
};

export type PreviewDeps = {
  /** The token as CoinGecko lists it; undefined, or a throw, when it cannot be read now. */
  market(mint: string): Promise<PreviewToken | undefined>;
  /** The page's owner's design. A page that cannot be read throws: it is not the same as having none. */
  page(mint: string): Promise<Published | undefined>;
  /** The Packs on sale; none when they cannot be read. */
  packs(): Promise<Pack[]>;
};

export async function readPreviewFacts(
  mint: string,
  requested: string | undefined,
  deps: PreviewDeps,
): Promise<PreviewFacts> {
  const [token, page, catalogue] = await Promise.all([
    deps.market(mint).catch(() => undefined),
    deps.page(mint),
    deps.packs().catch(() => []),
  ]);
  // As the token page lists them: the owner's choice of the Packs on sale, in the catalogue's order.
  const onPage = page ? catalogue.filter((p) => page.draft.packs.includes(p.code)) : catalogue;
  const linked = requested === undefined ? undefined : onPage.find((p) => p.code === requested);
  const shown = linked ?? onPage[0];
  return {
    mint,
    ...(token ? { token } : {}),
    ...(page
      ? { page: { id: page.id, revision: page.revision, title: page.draft.title, color: page.draft.color } }
      : {}),
    ...(shown
      ? {
          pack: {
            code: shown.code,
            name: shown.name,
            price: shown.price,
            category: shown.category.id,
            label: shown.category.label,
          },
        }
      : {}),
    linked: linked !== undefined,
    degraded: !token || catalogue.length === 0,
  };
}
