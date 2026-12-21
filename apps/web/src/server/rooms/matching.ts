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
 deadline INTEGER NOT NULL, code TEXT NOT NULL,
 PRIMARY KEY(room,player)
);
CREATE UNIQUE INDEX one_live_seat ON seats(player,queue) WHERE live=1;
CREATE TABLE generations (player TEXT NOT NULL, queue TEXT NOT NULL, generation INTEGER NOT NULL, PRIMARY KEY(player,queue));
`;

type Options = {
  identity: (mint: string) => Promise<boolean>;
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
  identity,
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
      prepare("DELETE FROM proposals WHERE expires<=?").run(at);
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
  function view(r: Row, wallet?: string, at = now()): Room {
    const seats = prepare("SELECT player,mint,live FROM seats WHERE room=? ORDER BY rowid").all(r.id);
    const expired = r.state !== "cancelled" && Number(r.cutoff) <= at;
    const index = seats.findIndex((s) => s.live && s.player === wallet);
    return {
      id: String(r.id),
      kind: r.invite ? "private" : "public",
      state: expired ? "expired" : (r.state as Room["state"]),
      code: String(r.code),
      mint: String(r.mint),
      terms: JSON.parse(String(r.terms)),
      cutoff: Number(r.cutoff),
      seats: seats.map((s) => ({ player: String(s.player), mint: String(s.mint) })),
      mine: !expired && index >= 0 ? { index } : undefined,
    };
  }
  function snapshot(body: (at: number) => RoomResult) {
    db.exec("BEGIN");
    try {
      return body(now());
    } finally {
      db.exec("ROLLBACK");
    }
  }
  function read(id: string, wallet?: string) {
    return snapshot((at) => {
      const r = row(id);
      return r ? { room: view(r, wallet, at) } : { error: "RoomMissing" };
    });
  }
  async function inspect(id: string, wallet?: string): Promise<RoomResult> {
    const result = read(id, wallet);
    if (!result.room?.mine) return result;
    const terms = await quote(result.room.code).catch(() => null);
    const current = read(id, wallet);
    return {
      ...current,
      pricesChanged: !!current.room?.mine && terms !== null && terms?.hash !== current.room.terms.hash,
    };
  }
  async function mine(code: string, wallet?: string) {
    const terms = await quote(code).catch(() => null);
    return snapshot((at) => {
      const r =
        wallet &&
        prepare(`SELECT rooms.* FROM seats JOIN rooms ON seats.room=rooms.id
        WHERE seats.player=? AND seats.live=1 AND rooms.cutoff>? AND (seats.code=? OR seats.queue=?)
        ORDER BY seats.code=? DESC,rooms.created LIMIT 1`).get(wallet, at, code, terms?.hash ?? "", code);
      if (r) return { room: view(r, wallet, at), pricesChanged: terms !== null && terms?.hash !== r.queue };
      if (terms === null) throw new Error("Pack list unavailable");
      return terms ? { terms } : { error: "PackUnavailable" };
    });
  }
  const generation = (wallet: string, hash: string) =>
    Number(
      prepare("SELECT generation FROM generations WHERE player=? AND queue=?").get(wallet, hash)
        ?.generation ?? 0,
    );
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
    input: Reserve & { wallet: string },
    proposal?: { id: string; target?: string; generation: number },
  ): Promise<RoomResult> {
    const { wallet, mint, code, hash } = input;
    if (mintProblem({ token: mint })) return { error: "InvalidMint" } as const;
    try {
      if (!(await identity(mint))) return { error: "NotToken" } as const;
    } catch {
      return { error: "IdentityUnavailable" } as const;
    }
    const terms = await quote(code);
    return run<RoomResult>((at) => {
      if (proposal && proposal.generation !== generation(wallet, hash)) return { error: "StaleReservation" };
      let room: Row | undefined;
      let deadline: number;
      if (input.kind === "invite") {
        const link = invited(input, terms);
        if ("error" in link) return link;
        room = link.room;
        // An invitee inherits the link’s waiting cutoff even if the host leaves.
        deadline = Number(room.cutoff);
      } else deadline = at + duration[input.kind];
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
          deadline,
          at,
        );
      } else {
        prepare("UPDATE rooms SET state='reserved', cutoff=? WHERE id=?").run(at + duration.reserved, id);
      }
      prepare(
        "INSERT INTO seats(room,queue,player,mint,reservation,deadline,code) VALUES(?,?,?,?,?,?,?)",
      ).run(id, hash, wallet, mint, random(16), deadline, code);
      return { room: stored(id, wallet), ...(secret ? { secret } : {}) };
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
    const { id, wallet, mint, seat } = input;
    return run<RoomResult>((at) => {
      const r = row(id);
      if (!r) return { error: "RoomMissing" };
      if (!seat || leaveBinding(input) !== seat) return { error: "SeatChanged" };
      prepare("DELETE FROM seats WHERE room=? AND player=? AND mint=?").run(id, wallet, mint);
      prepare(`INSERT INTO generations VALUES(?,?,1) ON CONFLICT(player,queue)
        DO UPDATE SET generation=generation+1`).run(wallet, r.queue);
      const remaining = prepare("SELECT deadline FROM seats WHERE room=?").get(id);
      const cutoff = Number(remaining?.deadline ?? at);
      const state = !remaining ? "cancelled" : cutoff <= at ? "expired" : "waiting";
      if (state === "expired") prepare("UPDATE seats SET live=0 WHERE room=?").run(id);
      prepare("UPDATE rooms SET state=?,cutoff=? WHERE id=?").run(state, cutoff, id);
      return { room: stored(id, wallet) };
    });
  }
  async function propose(input: Reserve & { wallet: string }) {
    const terms = await quote(input.code);
    return run((at) => {
      if (!terms || terms.hash !== input.hash) return { error: "TermsChanged" as const, terms };
      if (input.kind === "invite") {
        const link = invited(input, terms);
        if ("error" in link) return link;
        if (link.room.state === "reserved" && held(input.wallet, input.hash) !== input.id)
          return { error: "RoomFull" as const };
      }
      const revision = generation(input.wallet, input.hash);
      if (input.kind !== "public")
        return { binding: `${input.kind === "invite" ? input.id : random(32)}:${revision}` };
      // Players signing at the same time agree on the next id before either has a seat.
      prepare("INSERT OR IGNORE INTO proposals VALUES(?,?,?)").run(input.hash, random(32), at + 120000);
      const next = String(prepare("SELECT id FROM proposals WHERE queue=?").get(input.hash)?.id);
      const waiting = oldest(input.hash);
      return { binding: `${waiting?.id ?? next}/${waiting ? next : random(32)}:${revision}` };
    });
  }
  return { read, inspect, mine, reserve, leave, leaveBinding, propose, close: () => db.close() };
}
