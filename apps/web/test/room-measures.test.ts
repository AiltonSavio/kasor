import { expect, it } from "vitest";
import { finishOf } from "@/lib/games/board";
import { type Facts, measure, type RoomFact, reportLines } from "@/lib/games/measures";
import { bonk, monday, room, wif } from "./helpers/board";

it("a game is delivered once every Card is handed over, even while a value is unverified", () => {
  expect(finishOf(room())).toEqual({ state: "delivered", at: monday });
  const unpriced = room();
  unpriced.pulls[0].checkedCents = null;
  expect(finishOf(unpriced)).toEqual({ state: "delivered", at: monday });
  const waiting = room();
  waiting.pulls[1].state = "pending";
  expect(finishOf(waiting)).toBeUndefined();
});
it("a compensated or unwound game is recovered, a failed one is not yet, an invalidated one is void", () => {
  const paidBack = room();
  paidBack.pulls[1].state = "compensated";
  expect(finishOf(paidBack)?.state).toBe("recovered");
  expect(finishOf({ ...room(), unwound: true, handoverMs: null, pulls: [] })?.state).toBe("recovered");
  const failed = room();
  failed.pulls[1].state = "failed";
  expect(finishOf(failed)).toBeUndefined();
  expect(finishOf({ ...room(), invalidated: true })?.state).toBe("void");
});

const minute = 60_000;
const hour = 60 * minute;
const now = 100 * hour;
type Seats = [string, string?];
/** A room made at `at` hours, by default filled two minutes later and delivered ten minutes later. */
function fact(
  id: string,
  path: RoomFact["path"],
  [a, b]: Seats,
  at: number,
  extra: Partial<RoomFact> = {},
): RoomFact {
  const created = at * hour;
  const first = { private: "host", public: "public", again: "again" } as const;
  const second = { private: "invited", public: "public", again: "again" } as const;
  const seats = [{ player: a, mint: bonk }];
  const joins: RoomFact["joins"] = [{ player: a, how: first[path], test: false }];
  if (b) {
    seats.push({ player: b, mint: bonk });
    joins.push({ player: b, how: second[path], test: false });
  }
  return {
    id,
    path,
    seats,
    joins,
    created,
    cutoff: created + hour,
    cancelled: false,
    filled: b ? created + 2 * minute : null,
    finish: b ? { state: "delivered", at: created + 10 * minute } : undefined,
    ...extra,
  };
}
const open = (room: string, player: string, at: number, extra = {}) => ({
  room,
  player,
  at: at * hour,
  test: false,
  count: 1,
  ...extra,
});
const facts = (rooms: RoomFact[], opens: Facts["opens"] = [], visits: Facts["visits"] = []): Facts => ({
  rooms,
  opens,
  visits,
});

it("with nothing recorded every rate has a zero denominator and no median is made up", () => {
  const m = measure(facts([]), now);
  expect(m.visits).toBe(0);
  expect(m.paths.private).toEqual({
    created: 0,
    filled: 0,
    expired: 0,
    delivered: 0,
    recovered: 0,
    fill: { ms: null, of: 0 },
  });
  expect(m.invites).toEqual({ anonymous: 0, opened: 0, completed: 0 });
  expect(m.rematches).toEqual({ rooms: 0, pairs: 0, again: 0, open: 0 });
});
it("an invited wallet counts once, for its first delivered game, and never the host or a returning Player", () => {
  const rooms = [
    fact("r1", "private", ["ana", "ben"], 1),
    // Ben is a returning Player by now, and Cat opens the same link without playing.
    fact("r2", "private", ["ana", "ben"], 5),
    fact("r3", "private", ["ana"], 6),
    // Dan's first game was public, after an invitation he did not finish.
    fact("r4", "public", ["dan", "eve"], 8),
  ];
  const opens = [
    open("r1", "ben", 1),
    open("r1", "ana", 1),
    open("r2", "ben", 5),
    open("r3", "cat", 6),
    open("r2", "cat", 7),
    open("r3", "dan", 6),
    open("r3", "", 6, { count: 4 }),
  ];
  const m = measure(facts(rooms, opens), now);
  expect(m.invites).toEqual({ anonymous: 4, opened: 3, completed: 1 });
  expect(m.firstGames).toEqual({ host: 1, invited: 1, public: 2, again: 0 });
});
it("fill time is the median of filled rooms, apart for each path and for one or two mints", () => {
  const filled = (minutes: number, at: number) => ({ filled: at * hour + minutes * minute });
  const rooms = [
    fact("a", "public", ["a1", "a2"], 1, filled(1, 1)),
    fact("b", "public", ["b1", "b2"], 2, filled(3, 2)),
    fact("c", "public", ["c1", "c2"], 3, {
      ...filled(9, 3),
      seats: [
        { player: "c1", mint: bonk },
        { player: "c2", mint: wif },
      ],
    }),
    fact("d", "public", ["d1"], 4),
    fact("e", "public", ["e1"], 99.9),
    fact("f", "private", ["f1"], 5, { cancelled: true }),
    fact("g", "private", ["g1", "g2"], 6, filled(20, 6)),
  ];
  const m = measure(facts(rooms), now);
  expect(m.paths.public).toMatchObject({
    created: 5,
    filled: 3,
    expired: 1,
    fill: { ms: 3 * minute, of: 3 },
  });
  expect(m.paths.private).toMatchObject({ created: 2, expired: 0, fill: { ms: 20 * minute, of: 1 } });
  expect(m.mints.same).toEqual({ ms: 3 * minute, of: 3 });
  expect(m.mints.mixed).toEqual({ ms: 9 * minute, of: 1 });
});
it("a pair rematches when another room is delivered to both within 24 hours of the first", () => {
  const rooms = [
    fact("r1", "public", ["ana", "wil"], 1),
    fact("r2", "again", ["wil", "ana"], 2),
    fact("r3", "again", ["ana", "wil"], 3),
    // Twenty-five hours later is another game, not a rematch in time.
    fact("s1", "private", ["bea", "cal"], 10),
    fact("s2", "private", ["bea", "cal"], 35),
    // Compensated: not another completed room.
    fact("t1", "public", ["dee", "eli"], 20),
    fact("t2", "again", ["dee", "eli"], 21, { finish: { state: "recovered", at: null } }),
    // Its 24 hours are not over.
    fact("u1", "public", ["fay", "gus"], 90),
    fact("u2", "again", ["fay", "gus"], 91),
  ];
  const m = measure(facts(rooms), now);
  expect(m.rematches).toEqual({ rooms: 4, pairs: 3, again: 1, open: 1 });
  expect(m.paths.again).toMatchObject({ created: 4, delivered: 3, recovered: 1 });
});
it("test traffic is reported apart and never uses up a wallet's first game", () => {
  const tried = fact("t", "private", ["ana", "bot"], 1);
  tried.joins[1].test = true;
  const rooms = [tried, fact("r", "private", ["ana", "ben"], 2)];
  const opens = [
    open("t", "bot", 1, { test: true }),
    open("r", "ben", 2),
    open("r", "bot", 2, { test: true }),
  ];
  const visits = [
    { test: false, count: 7 },
    { test: false, count: 2 },
    { test: true, count: 30 },
  ];
  const real = measure(facts(rooms, opens, visits), now);
  expect(real).toMatchObject({
    visits: 9,
    invites: { opened: 1, completed: 1 },
    firstGames: { host: 1, invited: 1 },
  });
  expect(real.paths.private.created).toBe(1);
  const test = measure(facts(rooms, opens, visits), now, true);
  expect(test).toMatchObject({ visits: 30, invites: { opened: 1, completed: 1 } });
  expect(test.paths.private.created).toBe(1);
});
it("the report puts each rate's numbers beside it and says when there is nothing yet", () => {
  const empty = reportLines(measure(facts([]), now)).join("\n");
  expect(empty).toContain("Invited wallets that completed a first game: none yet (0 of 0)");
  expect(empty).toContain("Pairs that played again within 24 hours: none yet (0 of 0)");
  expect(empty).toContain("Private rooms: 0 made");
  expect(empty).not.toMatch(/NaN|null|undefined|%/);
  const rooms = [fact("r1", "private", ["ana", "ben"], 1), fact("r2", "again", ["ana", "ben"], 2)];
  const lines = reportLines(measure(facts(rooms, [open("r1", "ben", 1), open("r1", "cat", 1)]), now)).join(
    "\n",
  );
  expect(lines).toContain("Invited wallets that completed a first game: 50% (1 of 2)");
  expect(lines).toContain("Pairs that played again within 24 hours: 100% (1 of 1)");
  expect(lines).toContain("Finished rooms that were recovered: 0% (0 of 2)");
  expect(lines).toContain(
    "Private rooms: 1 made, 1 filled in a median 2 min, expired empty 0% (0 of 1), 1 delivered, 0 recovered",
  );
});

it("an invited wallet whose room was unwound still came by invitation when its rematch is delivered", () => {
  const unwound = fact("r1", "private", ["ana", "ben"], 1, { finish: { state: "recovered", at: null } });
  const rooms = [unwound, fact("r2", "again", ["ana", "ben"], 2, { previous: "r1" })];
  const m = measure(facts(rooms, [open("r1", "ben", 1)]), now);
  expect(m.invites).toMatchObject({ opened: 1, completed: 1 });
  expect(m.firstGames).toEqual({ host: 1, invited: 1, public: 0, again: 0 });
});
it("two test wallets that were matched and left are not a real room", () => {
  const joins = ["bot", "bot2"].map((player) => ({ player, how: "public" as const, test: true }));
  const left = fact("r1", "public", ["bot", "bot2"], 1, {
    seats: [],
    joins,
    cancelled: true,
    finish: undefined,
  });
  expect(measure(facts([left]), now).paths.public).toMatchObject({ created: 0, filled: 0 });
  expect(measure(facts([left]), now, true).paths.public).toMatchObject({ created: 1, filled: 1 });
});
it("a real Player's room stays real after a test wallet joined it and left", () => {
  const room = fact("r1", "public", ["ana"], 1);
  room.joins.push({ player: "bot", how: "public", test: true });
  expect(measure(facts([room]), now).paths.public.created).toBe(1);
});
it("the time to recovery runs from both Seats being taken, over the rooms whose end has a time", () => {
  const back = (id: string, minutes: number | null) =>
    fact(id, "private", ["ana", id], 1, {
      finish: { state: "recovered", at: minutes === null ? null : hour + (2 + minutes) * minute },
    });
  const m = measure(facts([back("r1", 10), back("r2", 30), back("r3", null)]), now);
  expect(m.recovery).toEqual({ ms: 20 * minute, of: 2 });
  expect(reportLines(m).join("\n")).toContain("paid back in a median 20 min (2 of 3 with a time)");
});
