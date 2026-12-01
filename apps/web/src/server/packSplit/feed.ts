// A machine's recent mainnet pulls from Collector Crypt's public feed (ticket 77, ADR 0006): what a split's prices come
// from on every network, since devnet pulls say nothing about real odds. The feed pages 200 pulls at a time.
import { createHash } from "node:crypto";
import { type CardFacts, factsOf } from "./answers";

export const MAINNET_FEED = "https://gacha.collectorcrypt.com";
const PAGE = 200;
const PAGES = 5;
const KEEP_MS = 3_600_000;
const TIMEOUT_MS = 20_000;

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

export function mainnetPulls(options: { api?: string; fetchFn?: typeof fetch; now?: () => number } = {}) {
  const { api = MAINNET_FEED, fetchFn = fetch, now = Date.now } = options;
  const kept = new Map<string, { at: number; value: { cards: CardFacts[]; snapshot: string } | undefined }>();

  async function read(code: string) {
    const cards: CardFacts[] = [];
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < PAGES; page++) {
      const url = new URL("/api/getAllWinners", api);
      url.searchParams.set("packType", code);
      url.searchParams.set("count", String(PAGE));
      if (cursor) url.searchParams.set("cursor", cursor);
      const res = await fetchFn(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`the pull feed answered ${res.status}`);
      const body = obj(await res.json());
      const data = Array.isArray(body?.data) ? body.data : [];
      for (const item of data) {
        const pull = obj(item);
        const metadata = obj(obj(pull?.nft)?.content)?.metadata;
        if (typeof pull?.nft_address !== "string" || !Array.isArray(obj(metadata)?.attributes)) continue;
        // the same reading as a delivered Card's, so a price and a decision never read one Card two ways
        cards.push(factsOf(metadata));
        names.push(pull.nft_address);
      }
      cursor = body?.hasMore === true && typeof body.nextCursor === "string" ? body.nextCursor : undefined;
      if (!cursor) break;
    }
    if (cards.length === 0) return undefined;
    const snapshot = createHash("sha256").update(names.join(",")).digest("hex").slice(0, 32);
    return { cards, snapshot };
  }

  return async (code: string) => {
    const hit = kept.get(code);
    if (hit && now() - hit.at < KEEP_MS) return hit.value;
    const value = await read(code);
    kept.set(code, { at: now(), value });
    return value;
  };
}
