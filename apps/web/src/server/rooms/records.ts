import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { findRoomAddress, type SlotIndex } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import type { Network } from "@/lib/config";
import type { Seat, Terms } from "@/lib/games/rooms";
import { openRecordFile } from "../recordFile";
import { matchesSchema, networkGuard, stamp } from "../recordStamp";
import type { RoomRunnerDeps } from "./runner";

type Store = RoomRunnerDeps["store"];
type SlotRecord = Awaited<ReturnType<Store["read"]>>;

const schema = `
CREATE TABLE funded (
 id TEXT PRIMARY KEY, network TEXT NOT NULL, room TEXT NOT NULL UNIQUE, room_id TEXT NOT NULL,
 attempt INTEGER NOT NULL, terms TEXT NOT NULL, seats TEXT NOT NULL, shares TEXT, created INTEGER NOT NULL,
 done INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX unsettled ON funded(created) WHERE done<2;
CREATE TABLE slots (
 room TEXT NOT NULL, slot INTEGER NOT NULL CHECK(slot IN (0,1)), record TEXT NOT NULL CHECK(json_valid(record)),
 PRIMARY KEY(room,slot)
);
CREATE TABLE entries (
 room TEXT NOT NULL, seat INTEGER NOT NULL CHECK(seat IN (0,1)), kind TEXT NOT NULL CHECK(kind IN ('open','join','leave')),
 issued TEXT NOT NULL, last_valid INTEGER NOT NULL, signature TEXT, signed TEXT,
 PRIMARY KEY(room,seat,kind)
);
CREATE TABLE receipts (
 signature TEXT PRIMARY KEY, room TEXT NOT NULL, what TEXT NOT NULL, at INTEGER NOT NULL,
 last_valid INTEGER NOT NULL, landed INTEGER
);
CREATE INDEX room_receipts ON receipts(room,at);
CREATE TABLE leases (room TEXT PRIMARY KEY, holder TEXT NOT NULL, until INTEGER NOT NULL);
`;
function fail(name: string): never {
  throw Object.assign(new Error(name), { name });
}
const exact = new Set(["price", "requestedAt"]);
const encode = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? String(v) : v));
const decode = (text: string): SlotRecord => JSON.parse(text, (k, v) => (exact.has(k) ? BigInt(v) : v));

type EntryKind = "open" | "join" | "leave";
/** A room's funded life on chain. Until the first Entry is sent it can begin again under a new id. */
export type Game = {
  id: string;
  room: Address;
  roomId: Uint8Array;
  attempt: number;
  terms: Terms;
  /** `sale` is the hash of the secret the Player's browser sells this room's Cards with. */
  seats: (Seat & { sale?: string })[];
  /** Unix milliseconds. */
  created: number;
  done: boolean;
};
export type RoomReceipt = {
  signature: string;
  what: string;
  at: number;
  /** The last block height it can land at. */
  lastValid: number;
  landed?: number;
};
export type SavedEntry = { issued: string; lastValid: number; signature?: string; signed?: string };
/** The first on-chain id is the room's own; later ones come from it, so anyone can work them out. */
const roomIdOf = (id: string, attempt: number) =>
  new Uint8Array(
    attempt === 0 ? Buffer.from(id, "hex") : createHash("sha256").update(`${id}:${attempt}`).digest(),
  );

type Options = {
  file: string;
  network: Network;
  now: () => number;
  /** How long a holder that stops renewing keeps a room. */
  leaseMs?: number;
  /** How long a caller waits for a room before `RoomBusy`. */
  waitMs?: number;
};
/**
 * The record of funded rooms: what was asked of the Vault for each Slot, the Players' signed entries, and who is
 * working on a room. Every write commits before it returns, because an intent is saved before the Vault or the chain
 * is asked. A failed read throws: an empty answer would ask the Vault for a second Pack.
 */
export function openFundedRooms({ file, network, now, leaseMs = 60_000, waitMs = 20_000 }: Options) {
  const { db, tx, prepare } = openRecordFile({
    file,
    network,
    name: "funded rooms",
    pragmas: "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;",
    migrations: [
      (db, n) => {
        db.exec(schema);
        stamp(db, n);
      },
    ],
    validate(db) {
      if (!matchesSchema(db, schema)) throw new Error("Unknown funded rooms schema");
    },
    otherNetwork: networkGuard("funded rooms", "funded", 1),
  });
  // The holder travels with its own call, so work that outlived its lease cannot pass for the next holder.
  const holding = new AsyncLocalStorage<{ room: Address; holder: string }>();

  function take(room: Address, holder: string) {
    return tx(() => {
      const at = now();
      return (
        prepare(`INSERT INTO leases VALUES(?,?,?) ON CONFLICT(room) DO UPDATE
          SET holder=excluded.holder, until=excluded.until WHERE leases.until<=?`).run(
          room,
          holder,
          at + leaseMs,
          at,
        ).changes === 1
      );
    });
  }
  /** Throws `RoomLeaseLost` unless the caller still holds the room. Ask it just before a call that cannot be undone. */
  function held(room: Address) {
    const mine = holding.getStore();
    const lease = prepare("SELECT holder,until FROM leases WHERE room=?").get(room);
    if (mine?.room !== room || lease?.holder !== mine.holder || Number(lease.until) <= now())
      fail("RoomLeaseLost");
  }
  const store: Store = {
    async exclusive(room, run) {
      // Work already holding the room goes straight on; waiting for itself would never end.
      if (holding.getStore()?.room === room) {
        held(room);
        return run();
      }
      const holder = randomUUID();
      const end = performance.now() + waitMs;
      while (!take(room, holder)) {
        if (performance.now() >= end) fail("RoomBusy");
        await pause(Math.min(50, waitMs));
      }
      const renew = setInterval(() => {
        try {
          prepare("UPDATE leases SET until=? WHERE room=? AND holder=? AND until>?").run(
            now() + leaseMs,
            room,
            holder,
            now(),
          );
        } catch {
          // An unrenewed lease runs out, and `held` then refuses this holder.
        }
      }, leaseMs / 3);
      renew.unref();
      try {
        return await holding.run({ room, holder }, run);
      } finally {
        clearInterval(renew);
        prepare("DELETE FROM leases WHERE room=? AND holder=?").run(room, holder);
      }
    },
    async read(room, slot) {
      const row = prepare("SELECT record FROM slots WHERE room=? AND slot=?").get(room, slot);
      return row ? decode(String(row.record)) : {};
    },
    async save(room: Address, slot: SlotIndex, record: SlotRecord) {
      tx(() => {
        held(room);
        prepare(`INSERT INTO slots VALUES(?,?,?)
          ON CONFLICT(room,slot) DO UPDATE SET record=excluded.record`).run(room, slot, encode(record));
      });
    },
  };
  function game(id: string): Game | undefined {
    const row = prepare("SELECT * FROM funded WHERE id=?").get(id);
    return (
      row && {
        id,
        room: row.room as Address,
        roomId: new Uint8Array(Buffer.from(String(row.room_id), "hex")),
        attempt: Number(row.attempt),
        terms: JSON.parse(String(row.terms)),
        seats: JSON.parse(String(row.seats)),
        created: Number(row.created),
        done: !!row.done,
      }
    );
  }
  function at(roomId: ArrayLike<number>) {
    const row = prepare("SELECT id FROM funded WHERE room_id=?").get(Buffer.from(roomId).toString("hex"));
    return row && game(String(row.id));
  }
  const started = (id: string) =>
    !!prepare(`SELECT 1 FROM funded JOIN entries ON entries.room=funded.room
      WHERE funded.id=? AND entries.signature IS NOT NULL LIMIT 1`).get(id);
  /** Begins the room's game under its next on-chain id. Refused once an Entry was sent. */
  async function begin(id: string, { terms, seats }: Pick<Game, "terms" | "seats">): Promise<Game> {
    const attempt = (game(id)?.attempt ?? -1) + 1;
    const roomId = roomIdOf(id, attempt);
    const room = await findRoomAddress(roomId);
    return tx(() => {
      if ((game(id)?.attempt ?? -1) + 1 !== attempt || started(id)) fail("RoomChanged");
      prepare(`INSERT INTO funded(id,network,room,room_id,attempt,terms,seats,created) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET room=excluded.room, room_id=excluded.room_id, attempt=excluded.attempt,
        terms=excluded.terms, seats=excluded.seats, shares=NULL`).run(
        id,
        network,
        room,
        Buffer.from(roomId).toString("hex"),
        attempt,
        JSON.stringify(terms),
        JSON.stringify(seats),
        now(),
      );
      return game(id) ?? fail("RoomChanged");
    });
  }
  /** The game a new room would begin with, before anything is kept. */
  async function draft(id: string, { terms, seats }: Pick<Game, "terms" | "seats">): Promise<Game> {
    const roomId = roomIdOf(id, 0);
    return {
      id,
      room: await findRoomAddress(roomId),
      roomId,
      attempt: 0,
      terms,
      seats,
      created: now(),
      done: false,
    };
  }
  const roomOf = async (id: string) => game(id)?.room ?? (await findRoomAddress(roomIdOf(id, 0)));
  /** Names the second Player, or nobody, while no second Entry is saved. */
  function seat(id: string, second?: Game["seats"][number]) {
    tx(() => {
      const current = game(id);
      if (!current || entry(current.room, 1, "join")?.signature) fail("RoomChanged");
      const seats = [current.seats[0], ...(second ? [second] : [])];
      prepare("UPDATE funded SET seats=? WHERE id=?").run(JSON.stringify(seats), id);
    });
  }
  function entry(room: Address, seat: SlotIndex, kind: EntryKind): SavedEntry | undefined {
    const row = prepare("SELECT * FROM entries WHERE room=? AND seat=? AND kind=?").get(room, seat, kind);
    return (
      row && {
        issued: String(row.issued),
        lastValid: Number(row.last_valid),
        ...(row.signature ? { signature: String(row.signature), signed: String(row.signed) } : {}),
      }
    );
  }
  /** Keeps the transaction handed to a Player. One already signed is never replaced. */
  function issue(room: Address, seat: SlotIndex, kind: EntryKind, issued: string, lastValid: number) {
    prepare(`INSERT INTO entries(room,seat,kind,issued,last_valid) VALUES(?,?,?,?,?)
      ON CONFLICT(room,seat,kind) DO UPDATE SET issued=excluded.issued, last_valid=excluded.last_valid
      WHERE entries.signature IS NULL`).run(room, seat, kind, issued, lastValid);
  }
  /** Saves the signed Entry before it is sent. False when another is saved already, or the room began again. */
  function sign(room: Address, seat: SlotIndex, kind: EntryKind, final: { signature: string; wire: string }) {
    return (
      prepare(
        `UPDATE entries SET signature=?, signed=? WHERE room=? AND seat=? AND kind=? AND signature IS NULL
          AND EXISTS (SELECT 1 FROM funded WHERE funded.room=entries.room)`,
      ).run(final.signature, final.wire, room, seat, kind).changes === 1
    );
  }
  /** Forgets a sent Entry that can no longer land. */
  function dropEntry(room: Address, seat: SlotIndex, kind: EntryKind, signature: string) {
    prepare("DELETE FROM entries WHERE room=? AND seat=? AND kind=? AND signature=?").run(
      room,
      seat,
      kind,
      signature,
    );
  }
  /** Rooms with an Entry sent and something still to do. */
  function unsettled() {
    const rows = prepare(`SELECT id FROM funded WHERE done<2 AND EXISTS
      (SELECT 1 FROM entries WHERE entries.room=funded.room AND entries.signature IS NOT NULL) ORDER BY created`).all();
    return rows.map((r) => game(String(r.id))).filter((g) => g !== undefined);
  }
  /** Rooms with nothing left to do. */
  function finished() {
    const rows = prepare("SELECT id FROM funded WHERE done=2 ORDER BY created").all();
    return rows.map((r) => game(String(r.id))).filter((g) => g !== undefined);
  }
  /** The buyback share of each Pack, in basis points, as they were when the Packs were reserved. */
  function keepShares(id: string, shares: [number, number]) {
    prepare("UPDATE funded SET shares=? WHERE id=?").run(JSON.stringify(shares), id);
  }
  function shares(id: string): [number, number] | undefined {
    const kept = prepare("SELECT shares FROM funded WHERE id=?").get(id)?.shares;
    return kept ? JSON.parse(String(kept)) : undefined;
  }
  /** The game is over for its Players, who may start another; a Card's value may still be waited for. */
  function finish(id: string) {
    prepare("UPDATE funded SET done=1 WHERE id=? AND done=0").run(id);
  }
  function settle(id: string) {
    prepare("UPDATE funded SET done=2 WHERE id=?").run(id);
  }
  /** Whether the Vault's price ever named a Battle's Pack another way. New Battles stop until somebody looks. */
  const memoMismatch = () =>
    !!prepare("SELECT 1 FROM slots WHERE json_extract(record,'$.memoMismatch') LIMIT 1").get();
  /** Whether the room's Seats are still bound to an Entry. */
  const bound = (id: string) => started(id) && !game(id)?.done;
  /** Keeps a transaction's name and signature before it is sent. */
  function sending(
    room: Address,
    { signature, what, lastValid }: Pick<RoomReceipt, "signature" | "what" | "lastValid">,
  ) {
    prepare("INSERT OR IGNORE INTO receipts(signature,room,what,at,last_valid) VALUES(?,?,?,?,?)").run(
      signature,
      room,
      what,
      now(),
      lastValid,
    );
  }
  function receipts(room: Address): RoomReceipt[] {
    return prepare("SELECT signature,what,at,last_valid,landed FROM receipts WHERE room=? ORDER BY at,rowid")
      .all(room)
      .map((r) => ({
        signature: String(r.signature),
        what: String(r.what),
        at: Number(r.at),
        lastValid: Number(r.last_valid),
        ...(r.landed === null ? {} : { landed: Number(r.landed) }),
      }));
  }
  function landed(signature: string, at: number) {
    prepare("UPDATE receipts SET landed=? WHERE signature=?").run(at, signature);
  }
  /** Forgets a transaction that failed on chain or can no longer land. */
  function dropReceipt(signature: string) {
    prepare("DELETE FROM receipts WHERE signature=? AND landed IS NULL").run(signature);
  }
  return {
    store,
    held,
    game,
    at,
    begin,
    draft,
    roomOf,
    seat,
    started,
    bound,
    memoMismatch,
    unsettled,
    finished,
    keepShares,
    shares,
    finish,
    settle,
    entry,
    issue,
    sign,
    dropEntry,
    sending,
    receipts,
    landed,
    dropReceipt,
    close: () => db.close(),
  };
}
export type FundedRooms = ReturnType<typeof openFundedRooms>;
