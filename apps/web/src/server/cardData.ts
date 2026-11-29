// What we can show about a Card beyond its slab and Buyback Price, from Collector Crypt's own keyless catalogue:
// `GET /cards/publicNft/<mint>` (the record) and `.../market` (the listing), see research/card-data-sources.md
// section 5. A field is shown only when its source returned it, with that source named. There is no market value,
// no price history and no chart, because nothing we can read has sales: the insured value is Collector Crypt's own
// figure, and the asking price is what a seller asks on its marketplace.
import { NETWORK, NETWORKS, type Network } from "../lib/config";
import { shareInFlight } from "../lib/inFlight";
import { isAllowedCardImage } from "../lib/rip3d/cardImage";

export type CardFact = { label: string; value: string; source: string; href?: string };

const CC = "Collector Crypt";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const dollars = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const askPrice = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const gradeNumber = (v: unknown) => /(\d+(?:\.\d+)?)\s*$/.exec(text(v))?.[1];

const words = (v: unknown) =>
  text(v)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Whether a record's catalogue entry is the Card's own: at least half of the set's words (the category's own words aside,
 * which the item name often leaves out) appear in the item name, and so does at least half of the entry's own card name when
 * it has one. "Pokemon Asc EN-Ascended Heroes" is the set of "2026 #236 Slurpuff PSA 9 Asc EN-Ascended Heroes"; "Texas
 * Rangers-Full" (card name "Twins-4,Rangers-3 Jun.14") is not the set of "2023 #080 Slowbro PSA 10 Japanese Sv2a- 151
 * Pokemon".
 */
function setIsTheCards(record: Rec): boolean {
  const category = new Set(words(record.category));
  const name = new Set(words(record.itemName));
  /** At least half of the words are in the item name (an item name often shortens a set); no words at all says nothing. */
  const inName = (list: string[]) =>
    list.length === 0 || list.filter((w) => name.has(w)).length * 2 >= list.length;
  // The entry's own name for the card, when it carries one, tells a Card from another card of the same set and year.
  return inName(words(record.set).filter((w) => !category.has(w))) && inName(words(record.gemrateCardName));
}

/**
 * Collector Crypt's records can carry the catalogue entry of another collectible: the set, year, parallel and population all
 * come from one grading-catalogue lookup, and on devnet that lookup is often another card's (a Luffy slab with a 2021
 * football set and a grade 9 population; a Pokémon Slowbro with the 2015 "Texas Rangers-Full" ticket set and the parallel
 * "Byron Buxton MLB Debut", Seeker run 2026-11-26). A catalogue field is trusted only when the entry agrees with the Card
 * itself: its year appears in the item name and its set is the Card's own. The population also needs its grade to be the
 * Card's own grade. The grade, cert number and insured value are the Card's own and are always kept. A field that is not
 * trusted is left out: nothing is shown rather than another collectible's fact.
 */
export function trustedParts(record: unknown): { catalogue: boolean; population: boolean } {
  const r = rec(record);
  const year = text(r.year);
  const pop = rec(r.population);
  const popGrade = gradeNumber(pop.grade);
  const catalogue = year !== "" && text(r.itemName).includes(year) && setIsTheCards(r);
  return {
    catalogue,
    population: catalogue && popGrade !== undefined && popGrade === gradeNumber(r.grade),
  };
}

/** The facts a record and its market state hold, in reading order; every one named with its source. */
export function factsFromRecords(record: unknown, market: unknown, network: Network): CardFact[] {
  const r = rec(record);
  const facts: CardFact[] = [];
  const add = (label: string, value: string, source: string, href?: string) => {
    if (value) facts.push(href ? { label, value, source, href } : { label, value, source });
  };

  const trust = trustedParts(record);
  add("Set", trust.catalogue ? text(r.set) : "", CC);
  add("Year", trust.catalogue ? text(r.year) : "", CC);
  const parallel = text(r.parallel);
  add("Parallel", trust.catalogue && parallel !== "Base" ? parallel : "", CC);
  const grader = text(r.gradingCompany);
  const grade = text(r.grade);
  add("Grade", grade ? [grader, grade].filter(Boolean).join(" ") : "", CC);
  // The cert number is shown only where it can be checked. Devnet's records give test numbers that differ from the slab in the
  // photograph (phone test 2026-11-26: Chopper 61161873 against 147610161 on the slab), so devnet shows none; on mainnet it links
  // to PSA's cert page, unless the record's own front image is filed under another cert number.
  const cert = network === "mainnet" ? text(r.gradingID) : "";
  const imageCert = /\/cert\/(\d+)\//.exec(text(r.frontImage))?.[1];
  const certShown = cert && (!imageCert || imageCert === cert) ? cert : "";
  const psaPage = grader === "PSA" && certShown ? `https://www.psacard.com/cert/${certShown}` : undefined;
  add("Cert number", certShown, CC, psaPage);
  const insured = Number(text(r.insuredValue));
  add("Insured value", insured > 0 ? dollars(insured) : "", CC);

  const pop = rec(r.population);
  const gradePop = Number(pop.gradePopulation);
  const totalPop = Number(pop.totalPopulation);
  if (
    trust.population &&
    Number.isFinite(gradePop) &&
    Number.isFinite(totalPop) &&
    totalPop > 0 &&
    gradePop >= 0
  ) {
    const gradeName = text(pop.grade).replace(/^g/i, "");
    const updated = text(pop.lastUpdated);
    const when = updated && !Number.isNaN(Date.parse(updated)) ? `, updated ${day(updated)}` : "";
    add(
      `${text(pop.gradingCompany) || grader || "Grader"} population`,
      `${gradePop} of ${totalPop} graded${grader ? ` ${grader}` : ""}${gradeName ? ` ${gradeName}` : ""}`,
      `Gemrate through ${CC}${when}`,
    );
  }

  const listing = rec(rec(market).listing);
  const price = Number(listing.price);
  if (Number.isFinite(price) && price > 0) add("Asking price", askPrice(price), `${CC} marketplace`);
  return facts;
}

export type CardDetails = {
  facts: CardFact[];
  /** Collector Crypt's full item name; the on-chain name is cut at 32 characters. */
  fullName?: string;
  /** The Card's picture on Collector Crypt's CDN: the address a pull gives, so a Card read later asks for the same one. */
  imageUrl?: string;
  /** Collector Crypt's insured value in dollars. */
  insuredValue?: number;
  /** What a seller asks on Collector Crypt's marketplace, in dollars, when the Card is listed. */
  askPrice?: number;
  /** PSA population: cards at this grade and all graded, with the date of the count. */
  population?: { atGrade: number; total: number; updated?: string };
};

const positive = (v: unknown) => {
  const n = Number(text(v));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** The numbers behind the facts, for the Card screen's bars and dots; each only when its source returned it. */
export function detailsFromRecords(record: unknown, market: unknown, network: Network): CardDetails {
  const r = rec(record);
  const pop = rec(r.population);
  const atGrade = Number(pop.gradePopulation);
  const total = Number(pop.totalPopulation);
  const updated = text(pop.lastUpdated);
  return {
    facts: factsFromRecords(record, market, network),
    fullName: text(r.itemName) || undefined,
    imageUrl: recordPicture(r),
    insuredValue: positive(r.insuredValue),
    askPrice: positive(rec(rec(market).listing).price),
    population:
      trustedParts(record).population &&
      Number.isFinite(atGrade) &&
      Number.isFinite(total) &&
      total > 0 &&
      atGrade >= 0
        ? { atGrade, total, updated: updated || undefined }
        : undefined,
  };
}

/** The record's front image at the size a pull gives (`images.frontM`), only from a host the app shows pictures from. */
function recordPicture(record: Rec): string | undefined {
  const front = rec(record.images).frontM;
  return typeof front === "string" && isAllowedCardImage(front) ? front : undefined;
}

type Deps = { now?: () => number; fetchFn?: typeof fetch; network?: Network; timeoutMs?: number };
const cache = new Map<string, { at: number; details: CardDetails }>();
/** A record, or `undefined` for one that was not there or could not be read, kept until `until`. */
const records = new Map<string, { until: number; record: unknown }>();
const readingRecords = new Map<string, Promise<unknown>>();
const TTL_MS = 5 * 60_000;
/** A Card Collector Crypt does not know (404) is not asked about again for this long. */
export const RECORD_ABSENT_TTL_MS = 60_000;
/** A record that could not be read (an error, no answer in time) is not asked for again for this long. */
export const RECORD_UNREAD_TTL_MS = 10_000;
/** How many Cards' records are kept at once: the ones asked for last. */
export const RECORDS_KEPT = 500;
/** How long Collector Crypt may take to answer. The browser gives our route six seconds; this ends before that. */
const UPSTREAM_TIMEOUT_MS = 4_000;

export function forgetCardFacts(): void {
  cache.clear();
  records.clear();
}

type Read = { json: unknown } | { missing: "absent" | "unread" };

/** One read of Collector Crypt: its JSON, or why there is none (`absent`: it answered 404; `unread`: anything else). */
async function readJson(url: string, fetchFn: typeof fetch, timeoutMs: number): Promise<Read> {
  try {
    const res = await fetchFn(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) return { json: await res.json() };
    return { missing: res.status === 404 ? "absent" : "unread" };
  } catch {
    return { missing: "unread" };
  }
}

async function getJson(url: string, fetchFn: typeof fetch, timeoutMs: number): Promise<unknown> {
  const read = await readJson(url, fetchFn, timeoutMs);
  return "json" in read ? read.json : undefined;
}

/** What is kept for a Card's record right now, most recently asked last; `undefined` when nothing is. */
function keptRecord(key: string, now: number): { record: unknown } | undefined {
  const hit = records.get(key);
  if (!hit) return undefined;
  if (now >= hit.until) {
    records.delete(key);
    return undefined;
  }
  // asked for again: it moves to the end, so the Cards let go first are the ones nobody asked about
  records.delete(key);
  records.set(key, hit);
  return hit;
}

function keepRecord(key: string, record: unknown, until: number): void {
  records.delete(key);
  records.set(key, { until, record });
  for (const oldest of records.keys()) {
    if (records.size <= RECORDS_KEPT) break;
    records.delete(oldest);
  }
}

const recordUrl = (card: string, network: Network) =>
  `${NETWORKS[network].marketApi}/cards/publicNft/${encodeURIComponent(card)}`;

/**
 * Collector Crypt's record of one Card, kept five minutes; requests that arrive together share one read. Undefined when
 * there is none, which is kept too, for a shorter time (a minute for a Card it does not know, ten seconds for a read that
 * failed), so that asking again and again for a made-up mint does not reach Collector Crypt each time.
 */
async function cardRecord(card: string, deps: Deps): Promise<unknown> {
  const network = deps.network ?? NETWORK;
  const key = `${network}|${card}`;
  const now = (deps.now ?? Date.now)();
  const kept = keptRecord(key, now);
  if (kept) return kept.record;
  return shareInFlight(readingRecords, key, async () => {
    const read = await readJson(
      recordUrl(card, network),
      deps.fetchFn ?? fetch,
      deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
    );
    if ("json" in read && read.json) {
      keepRecord(key, read.json, now + TTL_MS);
      return read.json;
    }
    const absent = "missing" in read && read.missing === "absent";
    keepRecord(key, undefined, now + (absent ? RECORD_ABSENT_TTL_MS : RECORD_UNREAD_TTL_MS));
    return undefined;
  });
}

/** The address of a Card's picture on Collector Crypt's CDN, from its record alone: the market listing is not read for it. */
export async function cardPicture(card: string, deps: Deps = {}): Promise<string | undefined> {
  return recordPicture(rec(await cardRecord(card, deps)));
}

export async function cardFacts(card: string, deps: Deps = {}): Promise<CardFact[]> {
  return (await cardDetails(card, deps)).facts;
}

/** The facts and numbers for one Card, cached five minutes per Card; none when its record cannot be read. */
export async function cardDetails(card: string, deps: Deps = {}): Promise<CardDetails> {
  const network = deps.network ?? NETWORK;
  const now = (deps.now ?? Date.now)();
  const hit = cache.get(`${network}|${card}`);
  if (hit && now - hit.at < TTL_MS) return hit.details;
  // a Card known to have no record has no facts: its market listing is not asked for either
  const known = keptRecord(`${network}|${card}`, now);
  if (known && !known.record) return { facts: [] };
  const [record, market] = await Promise.all([
    cardRecord(card, deps),
    getJson(
      `${recordUrl(card, network)}/market`,
      deps.fetchFn ?? fetch,
      deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
    ),
  ]);
  if (!record) return { facts: [] };
  const details = detailsFromRecords(record, market, network);
  cache.set(`${network}|${card}`, { at: now, details });
  return details;
}
