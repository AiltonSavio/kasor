import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { SlotIndex } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import type { Network } from "@/lib/config";
import { openRecordFile } from "../recordFile";
import { matchesSchema, networkGuard, stamp } from "../recordStamp";
import type { RoomRunnerDeps } from "./runner";

type Store = RoomRunnerDeps["store"];
type SlotRecord = Awaited<ReturnType<Store["read"]>>;

const schema = `
CREATE TABLE funded (
 id TEXT PRIMARY KEY, network TEXT NOT NULL, room TEXT NOT NULL UNIQUE, room_id TEXT NOT NULL,
 attempt INTEGER NOT NULL, terms TEXT NOT NULL, seats TEXT NOT NULL, created INTEGER NOT NULL,
 done INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX unsettled ON funded(created) WHERE done=0;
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
 signature TEXT PRIMARY KEY, room TEXT NOT NULL, what TEXT NOT NULL, at INTEGER NOT NULL, landed INTEGER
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
  return { store, held, close: () => db.close() };
}
