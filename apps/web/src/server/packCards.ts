// What a pack holds and what it paid out lately, from Collector Crypt's own keyless endpoints: `getNfts` (the cards a
// machine holds, highest insured value first) and `getAllWinners` (its pulls, newest first). Both answer with
// text/plain, so the body is parsed by hand. Every page is cached for five minutes per machine and cursor, so the
// pack screen never sends more requests than Collector Crypt's limit allows, and the browser never asks them directly.
import { address } from "@solana/kit";
import { rpc } from "../lib/chain";
import { CC_API, CORE_PROGRAM } from "../lib/config";

export type PackCard = {
  address: string;
  name: string;
  image: string | undefined;
  insuredValue: number | undefined;
  tier: string | undefined;
};
export type Pull = PackCard & { at: string | undefined };
export type Page<T> = { items: T[]; nextCursor: string | undefined };

const TIER_BY_PRIZE: Record<number, string> = { 1: "epic", 2: "rare", 3: "uncommon", 4: "common" };

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);
const num = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

function parseJson(text: string): Record<string, unknown> {
  try {
    return obj(JSON.parse(text));
  } catch {
    return {};
  }
}

/** The cards of `GET /api/getNfts`, in the order the service sends them (highest insured value first). */
export function parsePackCards(text: string): Page<PackCard> {
  const body = parseJson(text);
  const list = Array.isArray(body.nfts) ? body.nfts : [];
  const items = list.flatMap((item): PackCard[] => {
    const n = obj(item);
    const addr = str(n.nft_address) ?? str(n.id);
    const name = str(n.name);
    if (!addr || !name) return [];
    return [
      { address: addr, name, image: str(n.image), insuredValue: num(n.insured_value), tier: str(n.rarity) },
    ];
  });
  return { items, nextCursor: body.hasMore === true ? str(body.nextCursor) : undefined };
}

/** The pulls of `GET /api/getAllWinners`, newest first. The winner's wallet is dropped: nothing here shows it. */
export function parsePulls(text: string): Page<Pull> {
  const body = parseJson(text);
  const list = Array.isArray(body.data) ? body.data : [];
  const items = list.flatMap((item): Pull[] => {
    const r = obj(item);
    const nft = obj(r.nft);
    const content = obj(nft.content);
    const metadata = obj(content.metadata);
    const files = Array.isArray(content.files) ? content.files : [];
    const addr = str(nft.id) ?? str(r.nft_address);
    const name = str(metadata.name);
    if (!addr || !name) return [];
    return [
      {
        address: addr,
        name,
        image: str(nft.image) ?? str(obj(files[0]).cc_cdn) ?? str(obj(content.links).image),
        insuredValue: num(r.insuredValue),
        tier: typeof r.prize_tier === "number" ? TIER_BY_PRIZE[r.prize_tier] : undefined,
        at: str(r.timestamp) ?? str(r.created_at),
      },
    ];
  });
  return { items, nextCursor: body.hasMore === true ? str(body.nextCursor) : undefined };
}

type Deps = { now?: () => number; fetchFn?: typeof fetch };
const TTL_MS = 5 * 60_000;
const pages = new Map<string, { at: number; page: Page<PackCard | Pull> }>();

async function cached<T extends PackCard>(
  key: string,
  path: string,
  parse: (text: string) => Page<T>,
  deps: Deps,
): Promise<Page<T> | undefined> {
  const now = (deps.now ?? Date.now)();
  const hit = pages.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.page as Page<T>;
  try {
    const res = await (deps.fetchFn ?? fetch)(`${CC_API}${path}`, { cache: "no-store" });
    if (!res.ok) return undefined;
    const page = parse(await res.text());
    // Only an answer with something in it is remembered, so a failure is asked again soon.
    if (page.items.length === 0) return undefined;
    pages.set(key, { at: now, page });
    return page;
  } catch {
    return undefined;
  }
}

export const PAGE_SIZE = 20;

/** One page of the cards a machine holds, highest value first; undefined when the service cannot be read. */
export function packPage(code: string, cursor: string | undefined, deps: Deps = {}) {
  const c = encodeURIComponent(code);
  const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return cached(
    `cards|${code}|${cursor ?? ""}`,
    `/api/getNfts?code=${c}&limit=${PAGE_SIZE}${after}`,
    parsePackCards,
    deps,
  );
}

/** One page of a machine's latest pulls, newest first. */
export function pullsPage(code: string, cursor: string | undefined, deps: Deps = {}) {
  const c = encodeURIComponent(code);
  const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return cached(
    `pulls|${code}|${cursor ?? ""}`,
    `/api/getAllWinners?packType=${c}&count=${PAGE_SIZE}${after}`,
    parsePulls,
    deps,
  );
}

/** The program that owns each account, by address; undefined for an account that does not exist. */
export type OwnersOf = (addresses: string[]) => Promise<Map<string, string | undefined>>;

export const ownersOnChain: OwnersOf = async (addresses) => {
  const { value } = await rpc
    .getMultipleAccounts(
      addresses.map((a) => address(a)),
      { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
    )
    .send();
  return new Map(addresses.map((a, i) => [a, value[i]?.owner]));
};

const verdicts = new Map<string, { at: number; core: boolean }>();

/**
 * Whether every card on the machine's first page is a Metaplex Core asset, the only kind our program can hold.
 * `getNfts` does not say which standard a card is, so the owner of each card's account decides. Only a verdict read
 * from the chain is a verdict: it is kept for five minutes and, when a later read fails, it stands as the last known
 * one. When nothing was ever read (the page or the chain could not be asked) the answer is undefined: unknown, which
 * is not the same as "not Core".
 */
export async function machineIsCore(
  code: string,
  deps: Deps & { owners?: OwnersOf } = {},
): Promise<boolean | undefined> {
  const now = (deps.now ?? Date.now)();
  const known = verdicts.get(code);
  if (known && now - known.at < TTL_MS) return known.core;
  const page = await packPage(code, undefined, deps);
  if (!page) return known?.core;
  try {
    const owners = await (deps.owners ?? ownersOnChain)(page.items.map((c) => c.address));
    const core = page.items.every((c) => owners.get(c.address) === CORE_PROGRAM);
    verdicts.set(code, { at: now, core });
    return core;
  } catch {
    return known?.core;
  }
}

export function forgetPackPages(): void {
  pages.clear();
  verdicts.clear();
}
