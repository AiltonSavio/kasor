import { NETWORK, NETWORKS, type Network } from "../lib/config";
import { shareInFlight } from "../lib/inFlight";
import { isAllowedCardImage } from "../lib/rip3d/cardImage";

export type CardFact = { label: string; value: string; source: string; href?: string };

/** Where a fact comes from: the vault's own record, named by its role. */
const VAULT = "The vault";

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

function setIsTheCards(record: Rec): boolean {
  const category = new Set(words(record.category));
  const name = new Set(words(record.itemName));
  const inName = (list: string[]) =>
    list.length === 0 || list.filter((w) => name.has(w)).length * 2 >= list.length;
  return inName(words(record.set).filter((w) => !category.has(w))) && inName(words(record.gemrateCardName));
}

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

export function factsFromRecords(record: unknown, market: unknown, network: Network): CardFact[] {
  const r = rec(record);
  const facts: CardFact[] = [];
  const add = (label: string, value: string, source: string, href?: string) => {
    if (value) facts.push(href ? { label, value, source, href } : { label, value, source });
  };

  const trust = trustedParts(record);
  add("Set", trust.catalogue ? text(r.set) : "", VAULT);
  add("Year", trust.catalogue ? text(r.year) : "", VAULT);
  const parallel = text(r.parallel);
  add("Parallel", trust.catalogue && parallel !== "Base" ? parallel : "", VAULT);
  const grader = text(r.gradingCompany);
  const grade = text(r.grade);
  add("Grade", grade ? [grader, grade].filter(Boolean).join(" ") : "", VAULT);
  // The cert number is shown only where it can be checked. Devnet's records give test numbers that differ from the slab in the
  // photograph (phone test 2026-11-26: Chopper 61161873 against 147610161 on the slab), so devnet shows none; on mainnet it links
  // to PSA's cert page, unless the record's own front image is filed under another cert number.
  const cert = network === "mainnet" ? text(r.gradingID) : "";
  const imageCert = /\/cert\/(\d+)\//.exec(text(r.frontImage))?.[1];
  const certShown = cert && (!imageCert || imageCert === cert) ? cert : "";
  const psaPage = grader === "PSA" && certShown ? `https://www.psacard.com/cert/${certShown}` : undefined;
  add("Cert number", certShown, VAULT, psaPage);
  const insured = Number(text(r.insuredValue));
  add("Insured value", insured > 0 ? dollars(insured) : "", VAULT);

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
      `Gemrate${when}`,
    );
  }

  const listing = rec(rec(market).listing);
  const price = Number(listing.price);
  if (Number.isFinite(price) && price > 0) add("Asking price", askPrice(price), `${VAULT}'s marketplace`);
  return facts;
}

export type CardDetails = {
  facts: CardFact[];
  /** Collector Crypt's full item name; the on-chain name is cut at 32 characters. */
  fullName?: string;
  imageUrl?: string;
  insuredValue?: number;
  askPrice?: number;
  population?: { atGrade: number; total: number; updated?: string };
};

const positive = (v: unknown) => {
  const n = Number(text(v));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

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

function recordPicture(record: Rec): string | undefined {
  const front = rec(record.images).frontM;
  return typeof front === "string" && isAllowedCardImage(front) ? front : undefined;
}

type Deps = { now?: () => number; fetchFn?: typeof fetch; network?: Network; timeoutMs?: number };
const cache = new Map<string, { at: number; details: CardDetails }>();
/** A Card's record, or none: Collector Crypt does not know the Card, or its record could not be read (`unread`). */
type Kept = { record: unknown; unread?: true };
const records = new Map<string, Kept & { until: number }>();
const readingRecords = new Map<string, Promise<Kept>>();
const TTL_MS = 5 * 60_000;
export const RECORD_ABSENT_TTL_MS = 60_000;
export const RECORD_UNREAD_TTL_MS = 10_000;
export const RECORDS_KEPT = 500;
const UPSTREAM_TIMEOUT_MS = 4_000;
// A Worker's fetch sends no User-Agent, and Collector Crypt's CDN answers such a request 403.
const USER_AGENT = "Kasor/1.0";

export function forgetCardFacts(): void {
  cache.clear();
  records.clear();
}

type Read = { json: unknown } | { missing: "absent" | "unread" };

async function readJson(url: string, fetchFn: typeof fetch, timeoutMs: number): Promise<Read> {
  try {
    const res = await fetchFn(url, {
      cache: "no-store",
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return { json: await res.json() };
    if (res.status === 404) return { missing: "absent" };
    console.warn(`card-record: ${url} answered ${res.status}`);
    return { missing: "unread" };
  } catch (error) {
    console.warn(`card-record: ${url} failed: ${error instanceof Error ? error.message : String(error)}`);
    return { missing: "unread" };
  }
}

function keptRecord(key: string, now: number): (Kept & { until: number }) | undefined {
  const hit = records.get(key);
  if (!hit) return undefined;
  if (now >= hit.until) {
    records.delete(key);
    return undefined;
  }
  records.delete(key);
  records.set(key, hit);
  return hit;
}

function keepRecord(key: string, kept: Kept, until: number): void {
  records.delete(key);
  records.set(key, { ...kept, until });
  for (const oldest of records.keys()) {
    if (records.size <= RECORDS_KEPT) break;
    records.delete(oldest);
  }
}

const recordUrl = (card: string, network: Network) =>
  `${NETWORKS[network].marketApi}/cards/publicNft/${encodeURIComponent(card)}`;

async function cardRecord(card: string, deps: Deps): Promise<Kept> {
  const network = deps.network ?? NETWORK;
  const key = `${network}|${card}`;
  const now = (deps.now ?? Date.now)();
  const kept = keptRecord(key, now);
  if (kept) return kept;
  return shareInFlight(readingRecords, key, async () => {
    const read = await readJson(
      recordUrl(card, network),
      deps.fetchFn ?? fetch,
      deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
    );
    if ("json" in read && read.json) {
      keepRecord(key, { record: read.json }, now + TTL_MS);
      return { record: read.json };
    }
    const absent = "missing" in read && read.missing === "absent";
    const none: Kept = absent ? { record: undefined } : { record: undefined, unread: true };
    keepRecord(key, none, now + (absent ? RECORD_ABSENT_TTL_MS : RECORD_UNREAD_TTL_MS));
    return none;
  });
}

function recordSeconds(card: string, deps: Deps) {
  const hit = records.get(`${deps.network ?? NETWORK}|${card}`);
  return hit ? Math.max(0, Math.floor((hit.until - (deps.now ?? Date.now)()) / 1000)) : 0;
}

export async function cardPictureRead(card: string, deps: Deps = {}) {
  const imageUrl = await cardPicture(card, deps);
  return { imageUrl, seconds: imageUrl ? recordSeconds(card, deps) : 0 };
}

export async function cardPicture(card: string, deps: Deps = {}): Promise<string | undefined> {
  return recordPicture(rec((await cardRecord(card, deps)).record));
}

/** A Card's full name and picture, once its record is read. */
export async function cardNamed(card: string, deps: Deps = {}) {
  const record = rec((await cardRecord(card, deps)).record);
  const name = text(record.itemName);
  return name ? { name, imageUrl: recordPicture(record) ?? null } : undefined;
}

export async function cardFacts(card: string, deps: Deps = {}): Promise<CardFact[]> {
  return (await cardDetails(card, deps))?.facts ?? [];
}

/** None when the Card's record could not be read: not the same as a Card Collector Crypt has no record of. */
export async function cardDetails(card: string, deps: Deps = {}): Promise<CardDetails | undefined> {
  return (await cardDetailsRead(card, deps)).details;
}

export async function cardDetailsRead(card: string, deps: Deps = {}) {
  const network = deps.network ?? NETWORK;
  const now = (deps.now ?? Date.now)();
  const hit = cache.get(`${network}|${card}`);
  if (hit && now - hit.at < TTL_MS)
    return { details: hit.details, seconds: Math.floor((hit.at + TTL_MS - now) / 1000) };
  const known = keptRecord(`${network}|${card}`, now);
  if (known && !known.record) return { details: known.unread ? undefined : { facts: [] }, seconds: 0 };
  const [{ record, unread }, market] = await Promise.all([
    cardRecord(card, deps),
    readJson(
      `${recordUrl(card, network)}/market`,
      deps.fetchFn ?? fetch,
      deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
    ),
  ]);
  if (!record) return { details: unread ? undefined : { facts: [] }, seconds: 0 };
  const details = detailsFromRecords(record, "json" in market ? market.json : undefined, network);
  if ("missing" in market && market.missing === "unread") return { details, seconds: 0 };
  const seconds = recordSeconds(card, deps);
  cache.set(`${network}|${card}`, { at: (deps.now ?? Date.now)() + seconds * 1000 - TTL_MS, details });
  return { details, seconds };
}
