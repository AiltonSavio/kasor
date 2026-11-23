// What a pack holds and what it paid out lately, from Collector Crypt's own keyless endpoints (`getNfts`, sorted by
// insured value, and `getRecentWinners`). Answered with text/plain, so the body is parsed by hand. Cached for five
// minutes per machine so the pack screen never hammers the service.
import { CC_API } from "../lib/config";

export type PackCard = {
  address: string;
  name: string;
  image: string | undefined;
  insuredValue: number | undefined;
  tier: string | undefined;
};
export type Pull = {
  address: string;
  name: string;
  image: string | undefined;
  insuredValue: number | undefined;
  tier: string | undefined;
  at: string | undefined;
};

const TIER_BY_PRIZE: Record<number, string> = { 1: "epic", 2: "rare", 3: "uncommon", 4: "common" };

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** The cards of `GET /api/getNfts`, in the order the service sends them (highest insured value first). */
export function parsePackCards(text: string): PackCard[] {
  let body: { nfts?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(body.nfts)) return [];
  return body.nfts.flatMap((item): PackCard[] => {
    const n = item as Record<string, unknown>;
    const address = str(n.nft_address) ?? str(n.id);
    const name = str(n.name);
    if (!address || !name) return [];
    return [{ address, name, image: str(n.image), insuredValue: num(n.insured_value), tier: str(n.rarity) }];
  });
}

/** The pulls of `GET /api/getRecentWinners`, newest first. The winner's wallet is dropped: nothing here shows it. */
export function parsePulls(text: string): Pull[] {
  let body: { data?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(body.data)) return [];
  return body.data.flatMap((item): Pull[] => {
    const r = item as Record<string, unknown>;
    const nft = (r.nft ?? {}) as Record<string, unknown>;
    const content = (nft.content ?? {}) as Record<string, unknown>;
    const metadata = (content.metadata ?? {}) as Record<string, unknown>;
    const links = (content.links ?? {}) as Record<string, unknown>;
    const address = str(nft.id);
    const name = str(metadata.name);
    if (!address || !name) return [];
    return [
      {
        address,
        name,
        image: str(nft.image) ?? str(links.image),
        insuredValue: num(r.insuredValue),
        tier: typeof r.prize_tier === "number" ? TIER_BY_PRIZE[r.prize_tier] : undefined,
        at: str(r.timestamp),
      },
    ];
  });
}

type Entry = { at: number; cards: PackCard[]; pulls: Pull[] };
const cache = new Map<string, Entry>();
const TTL_MS = 5 * 60_000;

export async function packContents(
  code: string,
  options: { now?: () => number; fetchFn?: typeof fetch; cards?: number } = {},
): Promise<{ cards: PackCard[]; pulls: Pull[] }> {
  const now = (options.now ?? Date.now)();
  const hit = cache.get(code);
  if (hit && now - hit.at < TTL_MS) return hit;
  const fetchFn = options.fetchFn ?? fetch;
  const get = async (path: string) => {
    try {
      const res = await fetchFn(`${CC_API}${path}`, { cache: "no-store" });
      return res.ok ? await res.text() : "";
    } catch {
      return "";
    }
  };
  const c = encodeURIComponent(code);
  const [cardsText, pullsText] = await Promise.all([
    get(`/api/getNfts?code=${c}&limit=${options.cards ?? 6}`),
    get(`/api/getRecentWinners?packType=${c}`),
  ]);
  const entry: Entry = {
    at: now,
    cards: parsePackCards(cardsText).slice(0, options.cards ?? 6),
    pulls: parsePulls(pullsText),
  };
  // Only a successful answer is remembered, so a failure is asked again soon.
  if (entry.cards.length > 0 || entry.pulls.length > 0) cache.set(code, entry);
  return entry;
}
