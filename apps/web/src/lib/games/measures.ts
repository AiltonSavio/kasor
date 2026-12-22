import type { Finish } from "./board";
import type { Seat } from "./rooms";

/** How a Player came to a room: they made its link, followed it, were matched, or came back to play again. */
export type How = "host" | "invited" | "public" | "again";
type Path = "private" | "public" | "again";
export type RoomFact = {
  id: string;
  path: Path;
  /** The finished room this one is a rematch of. */
  previous?: string;
  created: number;
  cutoff: number;
  cancelled: boolean;
  /** When both Seats were first taken. */
  filled: number | null;
  seats: Seat[];
  joins: { player: string; how: How; test: boolean }[];
  finish: Finish;
};
export type Facts = {
  rooms: RoomFact[];
  /** `player` is empty for openings with no wallet connected. */
  opens: { room: string; player: string; test: boolean; at: number; count: number }[];
  visits: { test: boolean; count: number }[];
};
const REMATCH_MS = 86_400_000;

function median(times: number[]) {
  const sorted = times.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  const ms = !sorted.length ? null : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { ms, of: sorted.length };
}
/** A room is a test when whoever made it was one, or while a test wallet has a Seat in it. */
function isTest({ joins, seats }: RoomFact) {
  return joins.some((j, i) => j.test && (i === 0 || seats.some((s) => s.player === j.player)));
}

/** What rooms, invitations and returning Players add up to. Test traffic is counted only when asked for, alone. */
export function measure(facts: Facts, now: number, test = false) {
  const rooms = facts.rooms.filter((r) => isTest(r) === test);
  const delivered = rooms
    .flatMap((r) =>
      r.finish?.state === "delivered" && r.finish.at !== null && r.seats.length === 2
        ? [{ ...r, at: r.finish.at }]
        : [],
    )
    .sort((a, b) => a.at - b.at);

  function path(name: Path) {
    const of = rooms.filter((r) => r.path === name);
    return {
      created: of.length,
      filled: of.filter((r) => r.filled !== null).length,
      expired: of.filter((r) => r.filled === null && !r.cancelled && r.cutoff <= now).length,
      delivered: of.filter((r) => r.finish?.state === "delivered").length,
      recovered: of.filter((r) => r.finish?.state === "recovered").length,
      fill: median(fillTimes(of)),
    };
  }
  function fillTimes(of: RoomFact[]) {
    return of.flatMap((r) => (r.filled === null ? [] : [r.filled - r.created]));
  }
  const paired = rooms.filter((r) => r.seats.length === 2);
  const same = (r: RoomFact) => r.seats[0].mint === r.seats[1].mint;

  const byId = new Map(facts.rooms.map((r) => [r.id, r]));
  /** How a Player first came to a room. A rematch keeps the source its Seat had in the game before it. */
  function source(r: RoomFact, player: string): How | undefined {
    const how = r.joins.find((j) => j.player === player)?.how;
    const before = how === "again" && r.previous !== undefined ? byId.get(r.previous) : undefined;
    return before ? source(before, player) : how;
  }
  const first = new Map<string, { at: number; how?: How }>();
  const pairs = new Map<string, number[]>();
  for (const r of delivered) {
    for (const { player } of r.seats)
      if (!first.has(player)) first.set(player, { at: r.at, how: source(r, player) });
    const key = r.seats
      .map((s) => s.player)
      .sort()
      .join();
    pairs.set(key, [...(pairs.get(key) ?? []), r.at]);
  }
  const firstGames: Record<How, number> = { host: 0, invited: 0, public: 0, again: 0 };
  for (const { how } of first.values()) if (how) firstGames[how]++;

  const host = new Map(facts.rooms.map((r) => [r.id, r.joins.find((j) => j.how === "host")?.player]));
  const inRooms = new Set(rooms.map((r) => r.id));
  const opens = facts.opens.filter(
    (o) => o.test === test && host.has(o.room) && (test || inRooms.has(o.room)),
  );
  // One wallet, however many links it opened, at the first of them.
  const openers = new Map<string, number>();
  for (const { player, room, at } of opens)
    if (player && player !== host.get(room)) openers.set(player, Math.min(at, openers.get(player) ?? at));
  const invited = [...openers].filter(([player, at]) => (first.get(player)?.at ?? now) >= at);

  const games = [...pairs.values()];
  const recovered = rooms.filter((r) => r.finish?.state === "recovered");
  const watched = games.filter(([start]) => start + REMATCH_MS <= now);
  return {
    visits: facts.visits.filter((v) => v.test === test).reduce((sum, v) => sum + v.count, 0),
    paths: { private: path("private"), public: path("public"), again: path("again") },
    mints: {
      same: median(fillTimes(paired.filter(same))),
      mixed: median(fillTimes(paired.filter((r) => !same(r)))),
    },
    /** From both Seats being taken to everything owed being paid. */
    recovery: median(
      recovered.flatMap(({ filled, finish }) =>
        filled === null || !finish || finish.at === null ? [] : [finish.at - filled],
      ),
    ),
    invites: {
      anonymous: opens.filter((o) => !o.player).reduce((sum, o) => sum + o.count, 0),
      opened: invited.length,
      completed: invited.filter(([player]) => first.get(player)?.how === "invited").length,
    },
    firstGames,
    rematches: {
      /** Every delivered room after a pair's first, each once. */
      rooms: games.reduce((sum, times) => sum + times.length - 1, 0),
      /** Pairs whose 24 hours are over, those of them that played again in time, and pairs still inside theirs. */
      pairs: watched.length,
      again: watched.filter(([start, next]) => next !== undefined && next <= start + REMATCH_MS).length,
      open: games.length - watched.length,
    },
  };
}
export type Measures = ReturnType<typeof measure>;

const rate = (n: number, of: number) =>
  of === 0 ? "none yet (0 of 0)" : `${Math.round((100 * n) / of)}% (${n} of ${of})`;
const time = (ms: number) =>
  ms < 60_000 ? `${Math.round(ms / 1000)} sec` : `${Math.round(ms / 60_000)} min`;
const wait = ({ ms, of }: { ms: number | null; of: number }) =>
  ms === null ? "none filled yet" : `${of} filled in a median ${time(ms)}`;

/** The measures as the operator reads them. */
export function reportLines(m: Measures): string[] {
  const { paths, invites, firstGames: first, rematches } = m;
  const all = Object.values(paths);
  const sum = (key: "delivered" | "recovered") => all.reduce((total, p) => total + p[key], 0);
  const names = { private: "Private rooms", public: "Public rooms", again: "Play again rooms" };
  return [
    `Games visits: ${m.visits}`,
    ...(["private", "public", "again"] as const).map((key) => {
      const p = paths[key];
      return `${names[key]}: ${p.created} made, ${wait(p.fill)}, expired empty ${rate(p.expired, p.created)}, ${p.delivered} delivered, ${p.recovered} recovered`;
    }),
    `Both Players for one token: ${wait(m.mints.same)}`,
    `Players for two tokens: ${wait(m.mints.mixed)}`,
    `Invitations opened: by ${invites.opened} new wallets, and ${invites.anonymous} times with no wallet connected`,
    `Invited wallets that completed a first game: ${rate(invites.completed, invites.opened)}`,
    `First completed games: ${first.invited} by invitation, ${first.public} by public match, ${first.host} by a Player who invited, ${first.again} by playing again`,
    `Finished rooms that were recovered: ${rate(sum("recovered"), sum("recovered") + sum("delivered"))}${m.recovery.ms === null ? "" : `, paid back in a median ${time(m.recovery.ms)} (${m.recovery.of} of ${sum("recovered")} with a time)`}`,
    `Pairs that played again within 24 hours: ${rate(rematches.again, rematches.pairs)}, with ${rematches.open} still inside theirs`,
    `Rooms delivered to a pair that had played before: ${rematches.rooms}`,
  ];
}
