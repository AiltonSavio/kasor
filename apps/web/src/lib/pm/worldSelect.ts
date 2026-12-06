import { feedText, showsNeverShown } from "../playerWords";
import { inBand } from "../predict/band";
import type { Market } from "./market";
import { type OutsideMarket, SIMULATED_SENTENCE, type SubjectKind, worldAddress } from "./outside";

const TWO_DAYS = 48 * 3600;
const SOON = 20 * 60;
const ROUND_SOON = 5 * 60;
const ROUND_SHORT = 6 * 3600;
const MAX_PER_LEAGUE = 2;
const SOURCE = "Polymarket, read through Jupiter";
const FOLLOWS = `Its prices and its result come from the same market on ${SOURCE}.`;
/** Teams of the packs' top players come first among the games of a day. */
const PREFERRED = ["Spurs"];
const LEAGUES: Record<string, SubjectKind> = { nba: "nba", nfl: "nfl" };
const ASSETS = ["Bitcoin", "Ethereum", "Solana"];

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const int = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : undefined;

type Side = { marketId: string; title: string; yes: number; close: number; open: number };

function sideOf(raw: unknown): Side | undefined {
  const m = obj(raw);
  const marketId = str(m?.marketId);
  const title = str(m?.title);
  const close = int(m?.closeTime);
  const yes = int(obj(m?.pricing)?.buyYesPriceUsd);
  if (m?.status !== "open" || m.provider !== "polymarket" || !marketId || !title) return undefined;
  if (close === undefined || yes === undefined || !inBand(BigInt(yes))) return undefined;
  return { marketId, title: feedText(title), yes, close, open: int(m.openTime) ?? close };
}

function market(input: {
  side: Side;
  other: Side;
  title: string;
  kind: SubjectKind;
  rule: string;
  slug: string | undefined;
  now: number;
}): Market {
  const { side, other } = input;
  const outside: OutsideMarket = {
    venue: "world",
    simulated: true,
    kind: input.kind,
    marketId: side.marketId,
    yesUsd: side.yes,
    noUsd: other.yes,
  };
  return {
    market: worldAddress(side.marketId),
    creator: "world",
    mint: "",
    title: input.title,
    start: Math.min(side.open, input.now),
    end: side.close,
    last: input.now,
    liquidity: 0,
    yes: 0,
    no: 0,
    winner: 0,
    rule: {
      text: `${input.rule} ${SIMULATED_SENTENCE} ${FOLLOWS}`,
      source: SOURCE,
      verifyUrl: input.slug ? `https://polymarket.com/event/${input.slug}` : "https://polymarket.com",
    },
    outside,
  };
}

function inWindow(close: number, now: number, soon = SOON): boolean {
  return close > now + soon && close <= now + TWO_DAYS;
}

function gameOf(event: Raw, kind: SubjectKind, now: number): Market | undefined {
  const moneylines = (Array.isArray(event.markets) ? event.markets : []).filter(
    (m) => obj(m)?.sportsMarketType === "moneyline",
  );
  const [a, b] = moneylines.map(sideOf);
  if (!a || !b || a.close !== b.close || !inWindow(a.close, now)) return undefined;
  const title = `Will the ${a.title} beat the ${b.title}?`;
  if (showsNeverShown(title)) return undefined;
  return market({
    side: a,
    other: b,
    title,
    kind,
    rule: `Yes if the ${a.title} win the game. No if the ${b.title} win it.`,
    slug: str(obj(event.metadata)?.slug),
    now,
  });
}

function roundOf(event: Raw, now: number): Market | undefined {
  const name = str(obj(event.metadata)?.title) ?? "";
  const asset = ASSETS.find((a) => name.startsWith(`${a} Up or Down`));
  if (!asset) return undefined;
  const [up, down] = (Array.isArray(event.markets) ? event.markets : []).map(sideOf);
  if (!up || !down || up.title !== "Up" || down.title !== "Down" || !inWindow(up.close, now, ROUND_SOON))
    return undefined;
  const ends = /-\s*(\d{1,2}:\d{2}\s?[AP]M)\s*ET\s*$/i.exec(name)?.[1]?.replace(/(\d)([AP]M)/i, "$1 $2");
  const on = /\bon (.+?)\?$/.exec(name)?.[1];
  const when = ends ? `at ${ends.toUpperCase()} ET` : on ? `on ${on}` : "when this round ends";
  return market({
    side: up,
    other: down,
    title: `Will ${asset} be up ${when}?`,
    kind: "crypto",
    rule: `Yes if ${asset}'s price is up over the round. No if it is down.`,
    slug: str(obj(event.metadata)?.slug),
    now,
  });
}

const preferred = (m: Market) => PREFERRED.some((team) => m.title.includes(`the ${team} `));

/**
 * The World preview: a few single NBA and NFL games closing within two days and one crypto round, read from
 * Jupiter's events. This is the one place that says which markets World shows; World's own list replaces it.
 */
export function selectWorld(events: unknown[], now: number): Market[] {
  const games = new Map<SubjectKind, Market[]>();
  const rounds: Market[] = [];
  for (const raw of events) {
    const event = obj(raw);
    if (!event) continue;
    const tags = Array.isArray(event.tags) ? event.tags : [];
    const league = tags.find((t): t is string => typeof t === "string" && t in LEAGUES);
    if (event.category === "sports" && league) {
      const kind = LEAGUES[league];
      const found = kind && gameOf(event, kind, now);
      if (kind && found) games.set(kind, [...(games.get(kind) ?? []), found]);
    } else if (event.category === "crypto") {
      const found = roundOf(event, now);
      if (found) rounds.push(found);
    }
  }
  const byClose = (a: Market, b: Market) => a.end - b.end;
  const chosen = [...games.values()].flatMap((list) =>
    list
      .sort((a, b) => Number(preferred(b)) - Number(preferred(a)) || byClose(a, b))
      .slice(0, MAX_PER_LEAGUE),
  );
  const bitcoin = rounds.filter((m) => m.title.includes("Bitcoin"));
  const pool = bitcoin.length > 0 ? bitcoin : rounds;
  const short = pool.filter((m) => m.end <= now + ROUND_SHORT);
  const round = short.length > 0 ? short.sort((a, b) => b.end - a.end)[0] : pool.sort(byClose)[0];
  return [...chosen, ...(round ? [round] : [])].sort(byClose);
}
