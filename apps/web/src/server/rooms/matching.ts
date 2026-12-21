import { createHash } from "node:crypto";
import type { Network } from "@/lib/config";
import { roomPair } from "@/lib/games/availability";
import type { Leave, Reserve, Room, RoomPack, RoomResult, Terms } from "@/lib/games/rooms";
import { parseUsdc } from "@/lib/money";
import type { Pack } from "@/lib/packs";
import { mintProblem } from "@/lib/tokenPack/mintPath";
import { openRecordFile, type Row } from "../recordFile";
import { matchesSchema, networkGuard, stamp } from "../recordStamp";

const ROOM_POLICY_VERSION = 1;
const duration = { public: 600_000, private: 3_600_000, reserved: 600_000 };
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const schema = `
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
 PRIMARY KEY(room,player)
);
CREATE UNIQUE INDEX one_live_seat ON seats(player,queue) WHERE live=1;
`;

type Options = {
  file: string;
  network: Network;
  now: () => number;
  randomBytes: (size: number) => Buffer;
  catalog: () => Promise<readonly Pack[]>;
  version?: number;
};
export function openMatching({
  file,
  network,
  now,
  randomBytes,
  catalog,
  version = ROOM_POLICY_VERSION,
}: Options) {
  const { db, tx, prepare } = openRecordFile({
    file,
    network,
    name: "rooms",
    pragmas: "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;",
    migrations: [
      (db, n) => {
        db.exec(schema);
        stamp(db, n);
      },
    ],
    validate(db) {
      if (!matchesSchema(db, schema)) throw new Error("Unknown rooms schema");
    },
    otherNetwork: networkGuard("rooms", "rooms", 1),
  });
  const random = (size: number) => randomBytes(size).toString("hex");
  async function quote(code: string): Promise<Terms | undefined> {
    const pair = roomPair(await catalog(), code);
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
    const hash = digest(
      JSON.stringify([network, "room", packs.map((p) => [p.code, p.price]), entry, version]),
    );
    return { network, mode: "room", packs, entry, version, hash };
  }
  function run<T = RoomResult>(body: (at: number) => T): T {
    return tx(() => {
      const at = now();
      prepare(
        "UPDATE seats SET live=0 WHERE room IN (SELECT id FROM rooms WHERE state IN ('waiting','reserved') AND cutoff<=?)",
      ).run(at);
      prepare("UPDATE rooms SET state='expired' WHERE state IN ('waiting','reserved') AND cutoff<=?").run(at);
      return body(at);
    });
  }
  const row = (id: string) => prepare("SELECT * FROM rooms WHERE id=?").get(id);
  function stored(id: string, wallet: string) {
    const record = row(id);
    if (!record) throw new Error("Room record missing");
    return view(record, wallet);
  }
  const held = (wallet: string, hash: string) =>
    prepare("SELECT room FROM seats WHERE player=? AND queue=? AND live=1").get(wallet, hash)?.room as
      | string
      | undefined;
  function view(r: Row, wallet?: string): Room {
    const seats = prepare("SELECT player,mint,reservation,live FROM seats WHERE room=? ORDER BY rowid").all(
      r.id,
    );
    const mine = seats.find((s) => s.live && s.player === wallet);
    return {
      id: String(r.id),
      kind: r.invite ? "private" : "public",
      state: r.state as Room["state"],
      code: String(r.code),
      mint: String(r.mint),
      terms: JSON.parse(String(r.terms)),
      cutoff: Number(r.cutoff),
      seats: seats.map((s) => ({ player: String(s.player), mint: String(s.mint) })),
      mine: mine ? String(mine.reservation) : undefined,
    };
  }
  function read(id: string, wallet?: string) {
    return run<RoomResult>(() => {
      const r = row(id);
      return r ? { room: view(r, wallet) } : { error: "RoomMissing" };
    });
  }
  async function mine(code: string, wallet?: string) {
    const terms = await quote(code);
    return run<RoomResult>(() => {
      const id = wallet && terms && held(wallet, terms.hash);
      return id ? { room: stored(id, wallet), terms } : terms ? { terms } : { error: "PackUnavailable" };
    });
  }
  async function reserve(input: Reserve & { wallet: string }, proposal?: { id: string; target?: string }) {
    const { wallet, mint, code, hash } = input;
    const terms = await quote(code);
    return run<RoomResult>((at) => {
      if (mintProblem({ token: mint })) return { error: "InvalidMint" };
      let room: Row | undefined;
      if (input.kind === "invite") {
        room = row(input.id);
        if (!room) return { error: "RoomMissing" };
        if (room.invite !== digest(input.secret)) return { error: "BadInvite" };
        if (room.state === "expired") return { error: "Expired" };
        if (room.state === "cancelled") return { error: "Cancelled" };
        if (room.mint !== mint) return { error: "WrongMint" };
        if (room.code !== code || room.queue !== terms?.hash) return { error: "TermsChanged", terms };
      }
      if (!terms || terms.hash !== hash) return { error: "TermsChanged", terms };
      const existing = held(wallet, hash);
      if (existing) {
        if (room && room.id !== existing) return { error: "AlreadyReserved" };
        return { room: stored(existing, wallet) };
      }
      if (room?.state === "reserved") return { error: "RoomFull" };
      if (input.kind === "public") room = oldest(hash);
      if (room && proposal && room.id !== proposal.target && room.id !== proposal.id)
        return { error: "RoomChanged" };
      const proposed = proposal?.target;
      const id = String(room?.id ?? (proposed && !row(proposed) ? proposed : proposal?.id) ?? random(32));
      let secret: string | undefined;
      if (!room) {
        if (input.kind === "invite") return { error: "RoomMissing" };
        if (row(id)) return { error: "RoomChanged" };
        if (input.kind === "private") secret = random(16);
        else prepare("DELETE FROM proposals WHERE queue=? AND id=?").run(hash, id);
        prepare("INSERT INTO rooms VALUES(?,?,?,?,?,?,?,'waiting',?,?)").run(
          id,
          network,
          hash,
          JSON.stringify(terms),
          code,
          mint,
          secret ? digest(secret) : null,
          at + duration[input.kind],
          at,
        );
      } else {
        prepare("UPDATE rooms SET state='reserved', cutoff=? WHERE id=?").run(at + duration.reserved, id);
      }
      prepare("INSERT INTO seats(room,queue,player,mint,reservation) VALUES(?,?,?,?,?)").run(
        id,
        hash,
        wallet,
        mint,
        random(16),
      );
      return { room: stored(id, wallet), ...(secret ? { secret } : {}) };
    });
  }
  function oldest(hash: string) {
    return prepare(
      "SELECT * FROM rooms WHERE queue=? AND invite IS NULL AND state='waiting' ORDER BY created,rowid LIMIT 1",
    ).get(hash);
  }
  function leave({ id, wallet, mint, seat }: Leave & { wallet: string }) {
    return run<RoomResult>((at) => {
      const r = row(id);
      if (!r) return { error: "RoomMissing" };
      if (
        !prepare("DELETE FROM seats WHERE room=? AND player=? AND mint=? AND reservation=? AND live=1").run(
          id,
          wallet,
          mint,
          seat,
        ).changes
      )
        return { error: "SeatChanged" };
      const waiting = !!prepare("SELECT 1 FROM seats WHERE room=?").get(id);
      const kind = r.invite ? "private" : "public";
      prepare("UPDATE rooms SET state=?, cutoff=? WHERE id=?").run(
        waiting ? "waiting" : "cancelled",
        waiting ? at + duration[kind] : at,
        id,
      );
      return { room: stored(id, wallet) };
    });
  }
  function propose(input: Reserve) {
    if (input.kind === "invite") return { id: input.id, target: input.id };
    if (input.kind === "private") return { id: random(32), target: undefined };
    // Players signing at the same time must agree on the next id before either one has a seat.
    return run((at) => {
      prepare("DELETE FROM proposals WHERE expires<=?").run(at);
      prepare("INSERT OR IGNORE INTO proposals VALUES(?,?,?)").run(input.hash, random(32), at + 120000);
      const next = String(prepare("SELECT id FROM proposals WHERE queue=?").get(input.hash)?.id);
      const waiting = oldest(input.hash);
      return waiting ? { target: String(waiting.id), id: next } : { target: next, id: random(32) };
    });
  }
  return { read, mine, reserve, leave, propose, close: () => db.close() };
}
