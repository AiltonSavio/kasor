import { createHash } from "node:crypto";
import type { Network } from "@/lib/config";
import { battlePack, roomPair } from "@/lib/games/availability";
import type { Finish } from "@/lib/games/board";
import type { Facts, How } from "@/lib/games/measures";
import type {
  Again,
  Leave,
  Reserve,
  Room,
  RoomError,
  RoomPack,
  RoomResult,
  Seat,
  Terms,
} from "@/lib/games/rooms";
import { parseUsdc } from "@/lib/money";
import type { Pack } from "@/lib/packs";
import { mintProblem } from "@/lib/tokenPack/mintPath";
import { openRecordFile, type Row } from "../recordFile";
import { matchesSchema, networkGuard, stamp } from "../recordStamp";

const ROOM_POLICY_VERSION = 1;
const duration = { public: 600_000, private: 3_600_000, again: 3_600_000, reserved: 600_000 };
/** How long a paid room waits for its second Player: its joining time on chain. */
const PAID_WAIT_MS = 30 * 60_000;
/** The second Player needs this long to sign before the wait ends. */
const SIGNING_MS = 60_000;
/** How long a first Player's payment can take to be saved after it took the Seat. */
const PAYING_MS = 120_000;
/** No invite secret has this digest, and the public queue takes only rooms without one. */
const howJoined: Record<Reserve["kind"], How> = {
  private: "host",
  invite: "invited",
  public: "public",
  again: "again",
};
const NO_INVITE = "";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const schemaV1 = `
CREATE TABLE proposals (queue TEXT PRIMARY KEY, id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE rooms (
 id TEXT PRIMARY KEY, network TEXT NOT NULL, queue TEXT NOT NULL, terms TEXT NOT NULL,
 code TEXT NOT NULL, mint TEXT NOT NULL, invite TEXT,
 state TEXT NOT NULL CHECK(state IN ('waiting','reserved','expired','cancelled')),
 cutoff INTEGER NOT NULL, created INTEGER NOT NULL
);
CREATE INDEX waiting ON rooms(queue,created) WHERE state='waiting' AND invite IS NULL;
CREATE INDEX deadlines ON rooms(cutoff) WHERE state IN ('waiting','reserved');
CREATE TABLE seats (
 room TEXT NOT NULL REFERENCES rooms(id), queue TEXT NOT NULL, player TEXT NOT NULL,
 mint TEXT NOT NULL, reservation TEXT NOT NULL, live INTEGER NOT NULL DEFAULT 1,
 deadline INTEGER NOT NULL, code TEXT NOT NULL,
 PRIMARY KEY(room,player)
);
CREATE UNIQUE INDEX one_live_seat ON seats(player,queue) WHERE live=1;
CREATE TABLE generations (player TEXT NOT NULL, queue TEXT NOT NULL, generation INTEGER NOT NULL, PRIMARY KEY(player,queue));
`;
const measuresV2 = `
CREATE TABLE facts (
 room TEXT PRIMARY KEY REFERENCES rooms(id), filled INTEGER, previous TEXT REFERENCES rooms(id)
);
CREATE INDEX rematches ON facts(previous) WHERE previous IS NOT NULL;
CREATE TABLE joins (
 room TEXT NOT NULL REFERENCES rooms(id), player TEXT NOT NULL,
 how TEXT NOT NULL CHECK(how IN ('host','invited','public','again')), test INTEGER NOT NULL,
 PRIMARY KEY(room,player)
);
CREATE TABLE opens (
 room TEXT NOT NULL REFERENCES rooms(id), player TEXT NOT NULL, test INTEGER NOT NULL,
 at INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(room,player,test)
);
CREATE TABLE visits (
 day INTEGER NOT NULL, mint TEXT NOT NULL, test INTEGER NOT NULL, count INTEGER NOT NULL,
 PRIMARY KEY(day,mint,test)
);
`;

/** How far a paid room's Seats are held at a time, until its game is over. */
const FUNDED_HOLD_MS = 10 * 60_000;
/** How long after a game ended its Player is still told. */
const TOLD_FOR_MS = 24 * 60 * 60_000;

/** What a payment takes: the first Seat of a new room, or the second of one its first Player paid into. */
export type Taking = { id: string; kind: "open" | "join"; secret?: string };
type Asked = Reserve & { wallet: string };
type Mode = Terms["mode"];
const modeOf = (r: Row) => (JSON.parse(String(r.terms)) as Terms).mode;

type Options = {
  identity: (mint: string) => Promise<boolean>;
  file: string;
  network: Network;
  now: () => number;
  randomBytes: (size: number) => Buffer;
  catalog: () => Promise<readonly Pack[]>;
  version?: number;
  /** How the room's game ended, from the board's evidence. */
  finish?: (id: string) => Finish;
  /** Whether an Entry was sent for the room. Its Seats are then fixed. */
  funded?: (id: string) => boolean;
  /** Whether the room was paid into and is over, so an unplayed one gave the Entry back. */
  returned?: (id: string) => boolean;
  /** Whether new Pack Battles are taken. Closing them changes nothing for a Battle already paid into. */
  battles?: () => boolean;
};
export function openMatching({
  file,
  network,
  now,
  randomBytes,
  catalog,
  identity,
  version = ROOM_POLICY_VERSION,
  finish = () => undefined,
  funded = () => false,
  returned = () => false,
  battles = () => false,
}: Options) {
  const { db, tx, prepare } = openRecordFile({
    file,
    network,
    name: "rooms",
    pragmas: "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;",
    migrations: [
      (db, n) => {
        db.exec(schemaV1 + measuresV2);
        stamp(db, n);
      },
      (db) => db.exec(measuresV2),
    ],
    validate(db, version) {
      if (!matchesSchema(db, version === 1 ? schemaV1 : schemaV1 + measuresV2))
        throw new Error("Unknown rooms schema");
    },
    otherNetwork: networkGuard("rooms", "rooms", 1),
  });
  const random = (size: number) => randomBytes(size).toString("hex");
  async function quote(code: string, mode: Mode): Promise<Terms | undefined> {
    const list = await catalog();
    const same = mode === "battle" ? battlePack(list, code) : undefined;
    const pair = mode === "battle" ? same && { low: same, high: same } : roomPair(list, code);
    if (!pair) return;
    const pack = (p: Pack): RoomPack => ({
      code: p.code,
      name: p.name,
      price: String(parseUsdc(String(p.price))),
    });
    const packs: [RoomPack, RoomPack] = [pack(pair.low), pack(pair.high)];
    const sum = BigInt(packs[0].price) + BigInt(packs[1].price);
    if (sum % 2n) return;
    const entry = String(sum / 2n);
    const hash = digest(JSON.stringify([network, mode, packs.map((p) => [p.code, p.price]), entry, version]));
    return { network, mode, packs, entry, version, hash };
  }
  /** The game a request is for. A link and a rematch are for their own room's, whatever the page says. */
  function askedMode(input: Reserve): Mode {
    const from = input.kind === "invite" ? input.id : input.kind === "again" ? input.again : undefined;
    const kept = from === undefined ? undefined : row(from);
    return kept ? modeOf(kept) : (input.mode ?? "room");
  }
  const closed = (mode: Mode) => mode === "battle" && !battles();
  function run<T = RoomResult>(body: (at: number) => T): T {
    return tx(() => {
      const at = now();
      prepare("DELETE FROM proposals WHERE expires<=?").run(at);
      const late = prepare("SELECT id,state FROM rooms WHERE state IN ('waiting','reserved') AND cutoff<=?");
      for (const { id, state } of late.all(at)) {
        // A paid room that nobody joined takes no one else, and ends when its Entry is back.
        if (!funded(String(id))) expire(String(id));
        else if (state === "reserved")
          prepare("UPDATE rooms SET cutoff=? WHERE id=?").run(at + FUNDED_HOLD_MS, id);
      }
      return body(at);
    });
  }
  function expire(id: string) {
    prepare("UPDATE seats SET live=0 WHERE room=?").run(id);
    prepare("UPDATE rooms SET state='expired' WHERE id=?").run(id);
  }
  const row = (id: string) => prepare("SELECT * FROM rooms WHERE id=?").get(id);
  function stored(id: string, wallet: string) {
    const record = row(id);
    if (!record) throw new Error("Room record missing");
    return view(record, wallet);
  }
  function held(wallet: string, hash: string) {
    const room = prepare("SELECT room FROM seats WHERE player=? AND queue=? AND live=1").get(
      wallet,
      hash,
    )?.room;
    if (!room) return;
    if (!finish(String(room))) return String(room);
    prepare("UPDATE seats SET live=0 WHERE room=?").run(room);
  }
  /** Before its cutoff, or paid into: a paid room ends with its game, not with the clock. */
  const lasts = (r: Row, at: number) => Number(r.cutoff) > at || funded(String(r.id));
  function view(r: Row, wallet?: string, at = now()): Room {
    const seats = prepare("SELECT player,mint,live FROM seats WHERE room=? ORDER BY rowid").all(r.id);
    const finished = !!finish(String(r.id));
    const expired = !finished && r.state !== "cancelled" && !lasts(r, at);
    const index = seats.findIndex((s) => s.live && s.player === wallet);
    return {
      id: String(r.id),
      kind: r.invite === null ? "public" : "private",
      state: finished ? "finished" : expired ? "expired" : (r.state as Room["state"]),
      code: String(r.code),
      mint: String(r.mint),
      terms: JSON.parse(String(r.terms)),
      cutoff: Number(r.cutoff),
      seats: seats.map((s) => ({ player: String(s.player), mint: String(s.mint) })),
      mine: !finished && !expired && index >= 0 ? { index } : undefined,
    };
  }
  function snapshot<T = RoomResult>(body: (at: number) => T) {
    db.exec("BEGIN");
    try {
      return body(now());
    } finally {
      db.exec("ROLLBACK");
    }
  }
  function read(id: string, wallet?: string): RoomResult {
    return snapshot((at) => {
      const r = row(id);
      return r ? { room: view(r, wallet, at), ...heldFor(r, wallet) } : { error: "RoomMissing" };
    });
  }
  async function inspect(id: string, wallet?: string): Promise<RoomResult> {
    const result = read(id, wallet);
    if (!result.room?.mine) return result;
    const terms = await quote(result.room.code, result.room.terms.mode).catch(() => null);
    const current = read(id, wallet);
    return {
      ...current,
      pricesChanged: !!current.room?.mine && terms !== null && terms?.hash !== current.room.terms.hash,
    };
  }
  async function mine(code: string, wallet?: string, mode: Mode = "room"): Promise<RoomResult> {
    const terms = await quote(code, mode).catch(() => null);
    return snapshot((at) => {
      const seats = wallet
        ? prepare(`SELECT rooms.* FROM seats JOIN rooms ON seats.room=rooms.id
        WHERE seats.player=? AND seats.live=1 AND (seats.code=? OR seats.queue=?)
        ORDER BY seats.code=? DESC,rooms.created`).all(wallet, code, terms?.hash ?? "", code)
        : [];
      const r = seats.find((room) => modeOf(room) === mode && lasts(room, at) && !finish(String(room.id)));
      if (r)
        return {
          room: view(r, wallet, at),
          ...heldFor(r, wallet),
          pricesChanged: terms !== null && terms?.hash !== r.queue,
        };
      if (closed(mode)) return { error: "RoomsClosed" };
      if (terms === null) throw new Error("Pack list unavailable");
      return terms ? { terms } : { error: "PackUnavailable" };
    });
  }
  /** The games a wallet has a Seat in, and those of the last day that ended or gave its Entry back, newest first. */
  function playing(wallet: string): Room[] {
    return snapshot((at) => {
      const since = at - TOLD_FOR_MS;
      return prepare(`SELECT rooms.* FROM seats JOIN rooms ON seats.room=rooms.id
        WHERE seats.player=? AND (seats.live=1 OR rooms.created>?) ORDER BY rooms.created DESC`)
        .all(wallet, since)
        .flatMap((r) => {
          const room = view(r, wallet, at);
          const ended = finish(room.id)?.at ?? Number(r.created);
          const told =
            room.state === "finished" ? ended > since : room.state === "expired" && returned(room.id);
          return room.mine || told ? [room] : [];
        });
    });
  }
  const generation = (wallet: string, hash: string) =>
    Number(
      prepare("SELECT generation FROM generations WHERE player=? AND queue=?").get(wallet, hash)
        ?.generation ?? 0,
    );
  /** The pair's last finished game, starting from any earlier one: an old link and a new one offer one rematch. */
  function latest(id: string): string {
    const next = prepare(`SELECT rooms.id FROM facts JOIN rooms ON facts.room=rooms.id
      WHERE facts.previous=? ORDER BY rooms.created DESC,rooms.rowid DESC`)
      .all(id)
      .find((r) => finish(String(r.id)));
    return next ? latest(String(next.id)) : id;
  }
  /** Who a rematch that has not been played is held for, told only to its two Players. */
  function heldFor(r: Row, wallet?: string): { again?: Again } {
    const previous = prepare("SELECT previous FROM facts WHERE room=?").get(r.id)?.previous;
    if (!previous || finish(String(r.id))) return {};
    const offer = returning(String(previous), wallet);
    return "error" in offer ? {} : { again: offer.again };
  }
  /** The two Seats of a finished room, from the side of a wallet that held one. */
  function returning(asked: string, wallet?: string): { room: Row; again: Again } | { error: RoomError } {
    const previous = latest(asked);
    const room = row(previous);
    if (!room) return { error: "RoomMissing" };
    if (!finish(previous)) return { error: "ResultPending" };
    const seats = prepare("SELECT player,mint FROM seats WHERE room=? ORDER BY rowid")
      .all(previous)
      .map((s) => ({ player: String(s.player), mint: String(s.mint) }));
    const you = seats.find((s) => s.player === wallet);
    const rival = seats.find((s) => s.player !== wallet);
    if (!you || !rival) return { error: "NotYourRoom" };
    return { room, again: { id: previous, entry: JSON.parse(String(room.terms)).entry, you, rival } };
  }
  /** The rematch still waiting at these terms. A reservation holds the write lock, so there is never a second. */
  const openRematch = (previous: string, hash: string, at: number) =>
    prepare(`SELECT rooms.* FROM facts JOIN rooms ON facts.room=rooms.id
      WHERE facts.previous=? AND rooms.queue=? AND rooms.state IN ('waiting','reserved') AND rooms.cutoff>?
      ORDER BY rooms.created DESC,rooms.rowid DESC`)
      .all(previous, hash, at)
      .filter((r) => !finish(String(r.id)))
      // One that was paid for comes first, then the newest: an older one lost its payment.
      .sort((a, b) => Number(funded(String(b.id))) - Number(funded(String(a.id))))[0];
  /** What a Player of a finished room is offered: the rematch already waiting for them, or today's terms. */
  async function again(asked: string, wallet?: string): Promise<RoomResult> {
    const first = snapshot(() => returning(asked, wallet));
    if ("error" in first) return first;
    const terms = await quote(String(first.room.code), modeOf(first.room)).catch(() => null);
    return snapshot((at) => {
      const offer = returning(asked, wallet);
      if ("error" in offer) return offer;
      const previous = offer.again.id;
      const seat = prepare(`SELECT rooms.* FROM facts JOIN rooms ON facts.room=rooms.id
        JOIN seats ON seats.room=rooms.id
        WHERE facts.previous=? AND seats.player=? AND seats.live=1 AND rooms.cutoff>?`)
        .all(previous, wallet ?? "", at)
        .find((r) => !finish(String(r.id)));
      const open = seat ?? (terms ? openRematch(previous, terms.hash, at) : undefined);
      if (open)
        return {
          room: view(open, wallet, at),
          again: offer.again,
          pricesChanged: terms !== null && terms?.hash !== open.queue,
        };
      if (closed(modeOf(offer.room))) return { error: "RoomsClosed" };
      if (terms === null) throw new Error("Pack list unavailable");
      return terms ? { terms, again: offer.again } : { error: "PackUnavailable" };
    });
  }
  function rematch(input: Extract<Reserve, { kind: "again" }> & { wallet: string }, at: number) {
    const offer = returning(input.again, input.wallet);
    if ("error" in offer) return offer;
    if (offer.again.you.mint !== input.mint) return { error: "WrongMint" as const };
    if (offer.room.code !== input.code) return { error: "RoomChanged" as const };
    const previous = offer.again.id;
    return { previous, room: openRematch(previous, input.hash, at) };
  }
  function invited(
    input: Extract<Reserve, { kind: "invite" }>,
    terms: Terms | undefined,
  ): { room: Row } | { error: NonNullable<RoomResult["error"]>; terms?: Terms } {
    const room = row(input.id);
    if (!room) return { error: "RoomMissing" };
    if (room.invite !== digest(input.secret)) return { error: "BadInvite" };
    if (room.state === "expired") return { error: "Expired" };
    if (room.state === "cancelled") return { error: "Cancelled" };
    if (room.mint !== input.mint) return { error: "WrongMint" };
    if (room.code !== input.code || room.queue !== terms?.hash) return { error: "TermsChanged", terms };
    return { room };
  }
  async function reserve(
    input: Asked,
    proposal?: { id: string; target?: string; generation: number },
  ): Promise<RoomResult> {
    const { wallet, code, hash } = input;
    const unknown = await known(input);
    if (unknown) return { error: unknown };
    const terms = await quote(code, askedMode(input));
    return run<RoomResult>((at) => {
      if (proposal && proposal.generation !== generation(wallet, hash)) return { error: "StaleReservation" };
      let room: Row | undefined;
      let deadline: number;
      let previous: string | null = null;
      if (input.kind === "again") {
        const link = rematch(input, at);
        if ("error" in link) return link;
        ({ room, previous } = link);
        deadline = Number(room?.cutoff ?? at + duration.again);
      } else if (input.kind === "invite") {
        const link = invited(input, terms);
        if ("error" in link) return link;
        room = link.room;
        // An invitee inherits the link’s waiting cutoff even if the host leaves.
        deadline = Number(room.cutoff);
      } else deadline = at + duration[input.kind];
      if (!terms || terms.hash !== hash) return { error: "TermsChanged", terms };
      const existing = held(wallet, hash);
      if (existing) {
        const wanted = input.kind === "again" || input.kind === "invite";
        if (wanted && room?.id !== existing) return { error: "AlreadyReserved" };
        return { room: stored(existing, wallet) };
      }
      if (room?.state === "reserved") return { error: "RoomFull" };
      if (input.kind === "public") room = oldest(hash);
      if (room && proposal && room.id !== proposal.target && room.id !== proposal.id)
        return { error: "RoomChanged" };
      const proposed = proposal?.target;
      const id = String(room?.id ?? (proposed && !row(proposed) ? proposed : proposal?.id) ?? random(32));
      if (!room && row(id)) return { error: "RoomChanged" };
      if (!room && input.kind !== "private") prepare("DELETE FROM proposals WHERE id=?").run(id);
      const secret = !room && input.kind === "private" ? random(16) : undefined;
      sit(input, { id, terms, fresh: !room, previous, secret, deadline, at });
      return { room: stored(id, wallet), ...(secret ? { secret } : {}) };
    });
  }
  /** Writes one Player's Seat, and the room itself when it is a new one. */
  function sit(
    input: Asked,
    to: {
      id: string;
      terms: Terms;
      fresh: boolean;
      previous: string | null;
      secret?: string;
      deadline: number;
      at: number;
    },
  ) {
    const { wallet, mint, code, hash } = input;
    const { id, terms, fresh, previous, secret, deadline, at } = to;
    if (fresh) {
      prepare("INSERT INTO rooms VALUES(?,?,?,?,?,?,?,'waiting',?,?)").run(
        id,
        network,
        hash,
        JSON.stringify(terms),
        code,
        mint,
        secret ? digest(secret) : input.kind === "again" ? NO_INVITE : null,
        deadline,
        at,
      );
      prepare("INSERT INTO facts(room,previous) VALUES(?,?)").run(id, previous);
    } else {
      prepare("UPDATE rooms SET state='reserved', cutoff=? WHERE id=?").run(at + duration.reserved, id);
      prepare("UPDATE facts SET filled=coalesce(filled,?) WHERE room=?").run(at, id);
    }
    prepare("INSERT INTO seats(room,queue,player,mint,reservation,deadline,code) VALUES(?,?,?,?,?,?,?)").run(
      id,
      hash,
      wallet,
      mint,
      random(16),
      deadline,
      code,
    );
    const how = howJoined[input.kind];
    const test = Number(!!input.test);
    prepare("INSERT OR IGNORE INTO joins VALUES(?,?,?,?)").run(id, wallet, how, test);
    if (input.kind === "invite") opening(id, wallet, test, at);
  }
  const joinable = (r: Row, at: number) =>
    r.state === "waiting" && Number(r.cutoff) > at + SIGNING_MS && funded(String(r.id));
  /** Where a payment would sit: an open room its first Player paid into, or a new one. */
  function place(input: Asked, terms: Terms | undefined, at: number) {
    const { wallet, hash, kind } = input;
    if (!terms || terms.hash !== hash) return { error: "TermsChanged" as const, terms };
    const own = held(wallet, hash);
    if (own && funded(own)) return { error: "AlreadyReserved" as const };
    // Another payment of this wallet took that Seat and is not saved yet.
    if (own && at - Number(row(own)?.created) < PAYING_MS) return { error: "Paying" as const };
    if (kind === "public") {
      const waiting = prepare(
        "SELECT * FROM rooms WHERE queue=? AND invite IS NULL AND state='waiting' ORDER BY created,rowid",
      ).all(hash);
      const room = waiting.find((r) => joinable(r, at));
      if (!room && waiting.some((r) => at - Number(r.created) < PAYING_MS && !funded(String(r.id))))
        return { error: "HostPaying" as const };
      return { terms, own, room, previous: null };
    }
    if (kind === "private") return { terms, own, previous: null };
    const link =
      input.kind === "invite" ? invited(input, terms) : input.kind === "again" && rematch(input, at);
    if (!link) return { error: "RoomChanged" as const };
    if ("error" in link) return link;
    const previous = "previous" in link ? (link.previous as string) : null;
    const { room } = link;
    if (!room) return { terms, own, previous };
    if (room.state === "reserved") return { error: "RoomFull" as const };
    if (funded(String(room.id)))
      return joinable(room, at) ? { terms, own, room, previous } : { error: "Expired" as const };
    if (at - Number(room.created) < PAYING_MS) return { error: "HostPaying" as const };
    return kind === "again" ? { terms, own, previous } : { error: "Expired" as const };
  }
  async function known(input: Asked): Promise<RoomError | undefined> {
    if (closed(askedMode(input))) return "RoomsClosed";
    if (mintProblem({ token: input.mint })) return "InvalidMint";
    // A rematch keeps a mint that was checked when its Seat was first taken.
    if (input.kind === "again") return;
    try {
      return (await identity(input.mint)) ? undefined : "NotToken";
    } catch {
      return "IdentityUnavailable";
    }
  }
  /** What this wallet's payment would take. Nothing is kept until the payment is signed. */
  async function offer(
    input: Asked,
  ): Promise<(Taking & { terms: Terms }) | { error: RoomError; terms?: Terms }> {
    const error = await known(input);
    if (error) return { error };
    const terms = await quote(input.code, askedMode(input));
    return run((at) => {
      const to = place(input, terms, at);
      if ("error" in to)
        return { error: to.error ?? "RoomChanged", terms: "terms" in to ? to.terms : undefined };
      if (to.room) return { id: String(to.room.id), kind: "join", terms: to.terms };
      return {
        id: random(32),
        kind: "open",
        terms: to.terms,
        ...(input.kind === "private" ? { secret: random(16) } : {}),
      };
    });
  }
  /** Takes the Seat a signed payment is for, or says why it is gone. The signature on the payment is the proof. */
  async function take(input: Asked, { id, kind, secret }: Taking): Promise<RoomResult> {
    const mode = askedMode(input);
    if (closed(mode)) return { error: "RoomsClosed" };
    const terms = await quote(input.code, mode);
    return run<RoomResult>((at) => {
      const to = place(input, terms, at);
      if ("error" in to) return { error: to.error, terms: "terms" in to ? to.terms : undefined };
      const found = kind === "join" && input.kind === "public" ? row(id) : to.room;
      if (kind === "open" ? found || row(id) : !found || found.id !== id || !joinable(found, at))
        return { error: "RoomChanged" };
      // A Seat nobody paid for gives way to one that is.
      if (to.own) unseat(to.own, input.wallet, at);
      const deadline = kind === "open" ? at + PAID_WAIT_MS : Number(found?.cutoff);
      sit(input, {
        id,
        terms: to.terms,
        fresh: kind === "open",
        previous: to.previous,
        secret,
        deadline,
        at,
      });
      return { room: stored(id, input.wallet) };
    });
  }
  /** Empties one Seat. A paid room goes on waiting for a second Player. */
  function unseat(id: string, wallet: string, at: number) {
    const r = row(id);
    if (!r) return;
    prepare("DELETE FROM seats WHERE room=? AND player=?").run(id, wallet);
    prepare(`INSERT INTO generations VALUES(?,?,1) ON CONFLICT(player,queue)
      DO UPDATE SET generation=generation+1`).run(wallet, r.queue);
    const remaining = prepare("SELECT deadline FROM seats WHERE room=?").get(id);
    const cutoff = Number(remaining?.deadline ?? at);
    prepare("UPDATE rooms SET state=?,cutoff=? WHERE id=?").run(
      remaining ? "waiting" : "cancelled",
      cutoff,
      id,
    );
    if (remaining && cutoff <= at && !funded(id)) expire(id);
  }
  /** Whoever else has a Seat in a room its first Player is paid into. */
  const guest = (id: string, host: string) =>
    prepare("SELECT player FROM seats WHERE room=? AND player<>?").get(id, host)?.player as
      | string
      | undefined;
  /** Frees the Seat of a payment that never landed. */
  function vacate(id: string, wallet: string) {
    run((at) => {
      unseat(id, wallet, at);
      prepare("DELETE FROM joins WHERE room=? AND player=?").run(id, wallet);
      prepare("UPDATE facts SET filled=NULL WHERE room=?").run(id);
    });
  }
  function opening(id: string, player: string, test: number, at: number) {
    prepare(`INSERT INTO opens(room,player,test,at) VALUES(?,?,?,?)
      ON CONFLICT DO UPDATE SET count=count+(player='')`).run(id, player, test, at);
  }
  /** Someone holding a private room's link looked at it. The wallet is only what the browser says is connected. */
  function opened(link: { id: string; secret: string; wallet?: string }, test: boolean) {
    run((at) => {
      if (row(link.id)?.invite === digest(link.secret)) opening(link.id, link.wallet ?? "", Number(test), at);
    });
  }
  /** One visit to Games for a token, with nothing about who made it. */
  function visited(mint: string, test: boolean) {
    run((at) => {
      prepare(`INSERT INTO visits VALUES(?,?,?,1) ON CONFLICT DO UPDATE SET count=count+1`).run(
        Math.floor(at / 86_400_000),
        mint,
        Number(test),
      );
    });
  }
  /** What the measures are worked out from. Rooms made before they were kept are left out. */
  function facts(): Facts {
    return snapshot(() => {
      const joins = prepare("SELECT player,how,test FROM joins WHERE room=? ORDER BY rowid");
      const seats = prepare("SELECT player,mint FROM seats WHERE room=? ORDER BY rowid");
      return {
        rooms: prepare("SELECT rooms.*,filled,previous FROM facts JOIN rooms ON facts.room=rooms.id")
          .all()
          .map((r) => ({
            id: String(r.id),
            previous: r.previous === null ? undefined : String(r.previous),
            path: r.previous ? "again" : r.invite ? "private" : "public",
            created: Number(r.created),
            cutoff: Number(r.cutoff),
            cancelled: r.state === "cancelled",
            filled: r.filled === null ? null : Number(r.filled),
            seats: seats.all(r.id).map((s) => ({ player: String(s.player), mint: String(s.mint) })),
            joins: joins
              .all(r.id)
              .map((j) => ({ player: String(j.player), how: j.how as How, test: !!j.test })),
            finish: finish(String(r.id)),
          })),
        opens: prepare("SELECT * FROM opens")
          .all()
          .map((o) => ({
            room: String(o.room),
            player: String(o.player),
            test: !!o.test,
            at: Number(o.at),
            count: Number(o.count),
          })),
        visits: prepare("SELECT test,sum(count) AS count FROM visits GROUP BY test")
          .all()
          .map((v) => ({ test: !!v.test, count: Number(v.count) })),
      };
    });
  }
  function oldest(hash: string) {
    return prepare(
      "SELECT * FROM rooms WHERE queue=? AND invite IS NULL AND state='waiting' ORDER BY created,rowid LIMIT 1",
    ).get(hash);
  }
  function leaveBinding({ id, wallet, mint }: Leave & { wallet: string }) {
    const seat = prepare("SELECT reservation FROM seats WHERE room=? AND player=? AND mint=? AND live=1").get(
      id,
      wallet,
      mint,
    );
    return seat ? digest(String(seat.reservation)) : undefined;
  }
  function leave(input: Leave & { wallet: string; seat: string }) {
    const { id, wallet, seat } = input;
    return run<RoomResult>((at) => {
      const r = row(id);
      if (!r) return { error: "RoomMissing" };
      if (finish(id)) return { error: "RoomChanged" };
      if (!seat || leaveBinding(input) !== seat) return { error: "SeatChanged" };
      if (funded(id)) return { error: "RoomFunded" };
      unseat(id, wallet, at);
      return { room: stored(id, wallet) };
    });
  }
  /** Keeps a reserved room's Seats until `until`, only while they are still these Players' in this order. */
  function hold(id: string, seats: Seat[], until: number) {
    return run((at) => {
      const r = row(id);
      if (r?.state !== "reserved") return false;
      const now = view(r, undefined, at).seats;
      if (
        now.length !== seats.length ||
        now.some((s, i) => s.player !== seats[i].player || s.mint !== seats[i].mint)
      )
        return false;
      prepare("UPDATE rooms SET cutoff=max(cutoff,?) WHERE id=?").run(until, id);
      return true;
    });
  }
  /** Frees every Seat of a room that ended with no game: the first Player was paid back. */
  function release(id: string) {
    run((at) => {
      prepare("UPDATE seats SET live=0 WHERE room=?").run(id);
      prepare(
        "UPDATE rooms SET state='expired', cutoff=? WHERE id=? AND state IN ('waiting','reserved')",
      ).run(at, id);
    });
  }
  /** Players signing at the same time agree on the next id before either has a seat. */
  function nextId(queue: string, at: number) {
    prepare("INSERT OR IGNORE INTO proposals VALUES(?,?,?)").run(queue, random(32), at + 120000);
    return String(prepare("SELECT id FROM proposals WHERE queue=?").get(queue)?.id);
  }
  async function propose(input: Reserve & { wallet: string }) {
    const mode = askedMode(input);
    if (closed(mode)) return { error: "RoomsClosed" as const };
    const terms = await quote(input.code, mode);
    return run((at) => {
      if (!terms || terms.hash !== input.hash) return { error: "TermsChanged" as const, terms };
      if (input.kind === "invite") {
        const link = invited(input, terms);
        if ("error" in link) return link;
        if (link.room.state === "reserved" && held(input.wallet, input.hash) !== input.id)
          return { error: "RoomFull" as const };
      }
      const revision = generation(input.wallet, input.hash);
      if (input.kind === "again") {
        const link = rematch(input, at);
        if ("error" in link) return link;
        const next = link.room?.id ?? nextId(`again:${link.previous}:${input.hash}`, at);
        return { binding: `${next}:${revision}` };
      }
      if (input.kind !== "public")
        return { binding: `${input.kind === "invite" ? input.id : random(32)}:${revision}` };
      const next = nextId(input.hash, at);
      const waiting = oldest(input.hash);
      return { binding: `${waiting?.id ?? next}/${waiting ? next : random(32)}:${revision}` };
    });
  }
  return {
    /** Whether a new Battle would be taken now. */
    battles: () => battles(),
    read,
    inspect,
    mine,
    playing,
    again,
    reserve,
    offer,
    take,
    vacate,
    guest,
    leave,
    hold,
    release,
    leaveBinding,
    propose,
    opened,
    visited,
    facts,
    close: () => db.close(),
  };
}
