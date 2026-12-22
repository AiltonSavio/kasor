import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { RoomPack, SlotIndex } from "@kasor/sdk";
import {
  type Address,
  address,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
} from "@solana/kit";
import type { Network } from "@/lib/config";
import type { EntryError, Reserve, Room, RoomError, RoomResult, Seat, Terms } from "@/lib/games/rooms";
import { logMessageMismatch } from "../checkout/messageMismatch";
import { walletAdditions } from "../checkout/walletAdditions";
import type { Taking } from "./matching";
import type { FundedRooms, Game } from "./records";
import type { Offer, RoomView } from "./runner";

type Asked = Reserve & { wallet: Address };
/** One payment as the server wrote it. The Player's page carries it, sealed, so an unsigned one takes up nothing here. */
type Draft = Taking & { input: Asked; issued: string; lastValid: number };
export type EntryKind = "open" | "join" | "leave";
/** How long a room's Seats stay taken once the first Entry is sent: its joining time on chain, and a margin. */
export const HOLD_MS = 35 * 60_000;

export type EntryDeps = {
  network: Network;
  now(): number;
  records: FundedRooms;
  room(id: string): Room | undefined;
  /** Keeps the Seats of a reserved room until `until`; false when they are no longer these Players'. */
  hold(id: string, seats: Seat[], until: number): boolean;
  /** What a wallet's payment would take. Nothing is kept. */
  offer(input: Asked): Promise<(Taking & { terms: Terms }) | { error: RoomError; terms?: Terms }>;
  /** Takes the Seat a signed payment is for. */
  take(input: Asked, taking: Taking): Promise<RoomResult>;
  /** The USDC a wallet has. */
  holds(player: Address): Promise<bigint>;
  /** Whether the network would take this payment now. */
  lands(transaction: Uint8Array): Promise<boolean>;
  /** Frees the Seat of a payment that was not sent. */
  vacate(id: string, player: string): void;
  /** What the Mystery pool can still lend, or nothing while this server takes no Entry at these prices. */
  backing(packs: readonly [RoomPack, RoomPack]): Promise<bigint | undefined>;
  view(game: Game): Promise<RoomView | undefined>;
  /** Asks the Vault for both Packs once. Throws `PackAnswerStale` when their answers are too old to open a room. */
  reserve(offer: Offer): Promise<bigint>;
  /** Whether a transaction handed out before still leaves the Player time to sign it. */
  signable(lastValid: number): Promise<boolean>;
  build(
    game: Game,
    kind: EntryKind,
    seat: SlotIndex,
  ): Promise<{ transaction: Uint8Array; lastValid: number }>;
  cosign(transaction: Uint8Array): Promise<{ signature: string; wire: string }>;
  send(wire: string): Promise<void>;
  /** Whether a sent transaction landed, never can, or is still open. */
  outcome(signature: string, lastValid: number): Promise<"landed" | "dead" | "unknown">;
};
export type Issued = { transaction: string; entry: string; kind: EntryKind };
type Refused = { error: EntryError | RoomError; terms?: Terms };
const refused = (error: Refused["error"]): Refused => ({ error });
const named = (error: unknown) => (error instanceof Error ? error.name : "");
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const same = (a: readonly Seat[], b: readonly Seat[]) =>
  a.length === b.length && a.every((s, i) => s.player === b[i].player && s.mint === b[i].mint);

/** The Seat a wallet paid for, or is about to. */
export function seatOf(game: Pick<Game, "seats">, wallet?: string): SlotIndex | undefined {
  const [first, second] = game.seats;
  return first?.player === wallet ? 0 : second?.player === wallet ? 1 : undefined;
}
export function offerOf(game: Game): Offer {
  const [first] = game.seats;
  const pack = (i: SlotIndex) => ({
    code: game.terms.packs[i].code,
    price: BigInt(game.terms.packs[i].price),
  });
  return {
    roomId: game.roomId,
    first: { player: address(first.player), mint: address(first.mint) },
    packs: [pack(0), pack(1)],
    entry: BigInt(game.terms.entry),
    ...(game.terms.mode === "battle" ? { mode: "battle" as const } : {}),
  };
}

/**
 * The two Entries of a funded room. The server writes each transaction, the Player signs it in their own wallet, and
 * the server signs last: nothing a Player holds can be sent without it. A signed Entry is saved before it is sent.
 */
export function createEntries(deps: EntryDeps) {
  const { records } = deps;
  const key = randomBytes(32);
  const macOf = (body: string) => createHmac("sha256", key).update(body).digest();
  function seal(draft: Draft) {
    const body = Buffer.from(JSON.stringify(draft)).toString("base64url");
    return `${body}.${macOf(body).toString("base64url")}`;
  }
  /** Nothing for a payment this server did not write, or wrote before it last started. */
  function unseal(sealed: string): Draft | undefined {
    const [body, mac = ""] = sealed.split(".");
    const given = Buffer.from(mac, "base64url");
    const real = macOf(body);
    if (given.length !== real.length || !timingSafeEqual(given, real)) return;
    return JSON.parse(Buffer.from(body, "base64url").toString());
  }
  async function unbacked(game: Game): Promise<Refused | undefined> {
    const { packs, entry } = offerOf(game);
    const backing = await deps.backing(packs);
    if (backing === undefined) return refused("EntriesClosed");
    if (backing < entry * 2n) return refused("PoolCannotBackRoom");
  }
  /** The room's current game, begun again under a new on-chain id when its Seats changed before anyone paid. */
  async function gameFor(room: Room): Promise<Game | undefined> {
    const game = records.game(room.id);
    if (game && (records.entry(game.room, 0, "open")?.signature || same(game.seats, room.seats))) return game;
    if (room.state !== "reserved" || room.seats.length !== 2) return;
    return records.begin(room.id, { terms: room.terms, seats: room.seats });
  }
  async function pending(game: Game, seat: SlotIndex, kind: EntryKind) {
    const entry = records.entry(game.room, seat, kind);
    if (!entry?.signature) return false;
    if ((await deps.outcome(entry.signature, entry.lastValid)) !== "dead") return true;
    // The room itself outweighs a history that no longer lists the transaction.
    const view = await deps.view(game);
    if (view && (kind === "open" || view.state !== "Open")) return true;
    records.dropEntry(game.room, seat, kind, entry.signature);
    return false;
  }
  async function issue(id: string, wallet: Address, leaving = false): Promise<Issued | Refused> {
    const room = deps.room(id);
    if (!room) return refused("RoomMissing");
    const game = await gameFor(room);
    if (!game) return refused("NotReserved");
    const seat = seatOf(game, wallet);
    if (seat === undefined) return refused("NotYourRoom");
    const view = await deps.view(game);
    const kind: EntryKind = leaving ? "leave" : seat === 0 ? "open" : "join";
    if (view ? view.state !== "Open" || kind === "open" : kind === "leave") return refused("EntryClosed");
    if (!view && kind === "join") return refused("WaitingForHost");
    if (view && kind === "join" && BigInt(Math.floor(deps.now() / 1000)) > view.joinCutoff)
      return refused("EntryClosed");
    if (kind === "leave" && seat !== 0) return refused("EntryClosed");
    if (await pending(game, seat, kind)) return refused("EntrySent");
    if (kind !== "leave") {
      const no = await unbacked(game);
      if (no) return no;
    }
    // Asking again gives the same transaction, so nobody else's asking can spoil the one a Player is signing.
    const given = records.entry(game.room, seat, kind);
    if (given && (await deps.signable(given.lastValid)))
      return { transaction: given.issued, entry: game.terms.entry, kind };
    const { transaction, lastValid } = await deps.build(game, kind, seat);
    records.issue(game.room, seat, kind, base64(transaction), lastValid);
    return { transaction: base64(transaction), entry: game.terms.entry, kind };
  }
  /** The payment among `given` that this Player signed, with only what a wallet may add. */
  async function signedForm<T extends { kind: EntryKind; issued: string }>(
    id: string,
    wallet: Address,
    given: T[],
    signed: string,
  ): Promise<{ found: T; bytes: Uint8Array } | undefined> {
    let bytes: Uint8Array;
    let tx: ReturnType<ReturnType<typeof getTransactionDecoder>["decode"]>;
    try {
      bytes = new Uint8Array(Buffer.from(signed, "base64"));
      tx = getTransactionDecoder().decode(bytes);
    } catch {
      return;
    }
    const read = given.map((one) => ({
      one,
      verdict: walletAdditions(Buffer.from(one.issued, "base64"), bytes, deps.network),
    }));
    const found = read.find(({ verdict }) => !("refused" in verdict))?.one;
    if (!found) {
      for (const { one, verdict } of read)
        if ("refused" in verdict)
          logMessageMismatch("ROOM_ENTRY_CHANGED", `${id} ${one.kind}`, one.issued, bytes, verdict.refused);
      return;
    }
    const signature = tx.signatures[wallet];
    if (
      !signature ||
      !(await verifySignature(await getPublicKeyFromAddress(wallet), signature, tx.messageBytes))
    ) {
      const what = `${id} ${found.kind}`;
      logMessageMismatch("ROOM_ENTRY_UNSIGNED", what, found.issued, bytes, "not signed by the Player");
      return;
    }
    return { found, bytes };
  }
  /** Why the second Player cannot pay into this room now. */
  async function shut(game: Game): Promise<Refused | undefined> {
    const view = await deps.view(game);
    if (!view) return refused("WaitingForHost");
    if (view.state !== "Open" || BigInt(Math.floor(deps.now() / 1000)) > view.joinCutoff)
      return refused("EntryClosed");
    if (records.entry(game.room, 0, "leave")?.signature) return refused("SeatChanged");
  }
  /** Writes the one payment that takes this Player's Seat: a new room's first Entry, or a waiting room's second. */
  async function start(
    wallet: Address,
    ask: Reserve,
  ): Promise<(Issued & { id: string; draft: string; secret?: string }) | Refused> {
    const input = { ...ask, wallet };
    const to = await deps.offer(input);
    if ("error" in to) return to;
    const { id, kind, terms, secret } = to;
    const seat = { player: wallet, mint: ask.mint };
    const paid = kind === "join" ? records.game(id) : undefined;
    if (kind === "join" && !paid) return refused("RoomMissing");
    const game = paid
      ? { ...paid, seats: [paid.seats[0], seat] }
      : await records.draft(id, { terms, seats: [seat] });
    const no = (paid && (await shut(paid))) ?? (await unbacked(game));
    if (no) return no;
    if ((await deps.holds(wallet)) < BigInt(terms.entry)) return refused("NotEnoughUsdc");
    const { transaction, lastValid } = await deps.build(game, kind, kind === "open" ? 0 : 1);
    const issued = base64(transaction);
    return {
      transaction: issued,
      entry: terms.entry,
      kind,
      id,
      secret,
      draft: seal({ input, id, kind, secret, issued, lastValid }),
    };
  }
  /** Takes the Seat and sends the payment, once the Player signed it. */
  async function finish(
    wallet: Address,
    sealed: string,
    signed: string,
    /** The hash of the secret this Player's browser sells the room's Cards with. */
    sale?: string,
  ): Promise<{ signature: string; id: string } | Refused> {
    const draft = unseal(sealed);
    if (!draft) return refused("EntryTooLate");
    if (draft.input.wallet !== wallet) return refused("EntryChanged");
    const { id, input, kind, issued, lastValid } = draft;
    const read = await signedForm(id, wallet, [{ kind, issued }], signed);
    if (!read) return refused("EntryChanged");
    const index: SlotIndex = kind === "open" ? 0 : 1;
    const seat = { player: wallet, mint: input.mint, ...(sale ? { sale } : {}) };
    const room = await records.roomOf(id);
    return records.store.exclusive(room, async () => {
      const saved = records.entry(room, index, kind);
      if (saved?.signature)
        return saved.issued === issued ? { signature: saved.signature, id } : refused("RoomFull");
      const before = kind === "join" ? records.game(id) : undefined;
      const no = before && (await shut(before));
      if (no) return no;
      // A payment that cannot land would hold the Seat, and ask the Vault for Packs, for nothing.
      if (!(await deps.lands(read.bytes))) return refused("WouldFail");
      const taken = await deps.take(input, draft);
      if (!taken.room) return { error: taken.error ?? "RoomChanged", terms: taken.terms };
      let final: { signature: string; wire: string };
      try {
        if (kind === "join") records.seat(id, seat);
        else {
          // The Vault is asked for the two Packs only now: a stranger can ask for a payment, but not sign it.
          await deps.reserve(offerOf(await records.begin(id, { terms: taken.room.terms, seats: [seat] })));
        }
        final = await deps.cosign(read.bytes);
        records.issue(room, index, kind, issued, lastValid);
        if (!records.sign(room, index, kind, final)) throw new Error("Another Entry was saved");
        // Saved first: from here on nobody can take the Seat, so one already gone is seen before anything is sent.
        const seats = deps.room(id)?.seats ?? [];
        if (!same(seats, records.game(id)?.seats ?? [])) {
          records.dropEntry(room, index, kind, final.signature);
          throw Object.assign(new Error("SeatChanged"), { name: "SeatChanged" });
        }
      } catch (error) {
        if (kind === "join") records.seat(id);
        deps.vacate(id, wallet);
        if (named(error) === "SeatChanged") return refused("SeatChanged");
        // A Battle's two Packs came with different terms, which the program refuses.
        if (named(error) === "PackTermsDiffer") return refused("WouldFail");
        if (named(error) !== "PackAnswerStale" && named(error) !== "PackRequestUncertain") throw error;
        return refused("EntryTooLate");
      }
      // A lost answer is settled later from the chain, by this signature.
      await deps.send(final.wire).catch(() => {});
      return { signature: final.signature, id };
    });
  }
  async function submit(
    id: string,
    wallet: Address,
    signed: string,
  ): Promise<{ signature: string } | Refused> {
    const game = records.game(id);
    if (!game) return refused("NotReserved");
    const seat = seatOf(game, wallet);
    if (seat === undefined) return refused("NotYourRoom");
    const kinds: EntryKind[] = seat === 0 ? ["open", "leave"] : ["join"];
    const given = kinds.flatMap((kind) => {
      const entry = records.entry(game.room, seat, kind);
      return entry ? [{ kind, issued: entry.issued, entry }] : [];
    });
    const read = await signedForm(id, wallet, given, signed);
    if (!read) return refused("EntryChanged");
    const { bytes } = read;
    const { kind, entry } = read.found;
    if (entry.signature) return { signature: entry.signature };
    return records.store.exclusive(game.room, async () => {
      // The same signed Entry can arrive twice at once: the second finds what the first saved.
      const saved = records.entry(game.room, seat, kind)?.signature;
      if (saved) return { signature: saved };
      if (kind === "open") {
        // The Vault is asked for the two Packs only now: a stranger can ask for a transaction, but not sign it.
        try {
          await deps.reserve(offerOf(game));
        } catch (error) {
          if (named(error) !== "PackAnswerStale" && named(error) !== "PackRequestUncertain") throw error;
          // Nothing the server signed names these Packs, so a new id cannot pay twice.
          await records.begin(id, game);
          return refused("EntryTooLate");
        }
      }
      const final = await deps.cosign(bytes);
      if (!records.sign(game.room, seat, kind, final)) return refused("EntrySent");
      // Saved first: from then on neither Seat can be left, so a Seat already gone is seen here, before anything is sent.
      if (kind === "open" && !deps.hold(id, game.seats, deps.now() + HOLD_MS)) {
        records.dropEntry(game.room, seat, kind, final.signature);
        return refused("SeatChanged");
      }
      // A lost answer is settled later from the chain, by this signature.
      await deps.send(final.wire).catch(() => {});
      return { signature: final.signature };
    });
  }
  return { start, finish, issue, submit };
}
