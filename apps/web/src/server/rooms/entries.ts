import type { RoomPack, SlotIndex } from "@kasor/sdk";
import {
  type Address,
  address,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
} from "@solana/kit";
import type { Network } from "@/lib/config";
import type { EntryError, Room, Seat } from "@/lib/games/rooms";
import { logMessageMismatch } from "../checkout/messageMismatch";
import { walletAdditions } from "../checkout/walletAdditions";
import type { FundedRooms, Game } from "./records";
import type { Offer, RoomView } from "./runner";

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
type Refused = { error: EntryError };
const refused = (error: EntryError): Refused => ({ error });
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
  };
}

/**
 * The two Entries of a funded room. The server writes each transaction, the Player signs it in their own wallet, and
 * the server signs last: nothing a Player holds can be sent without it. A signed Entry is saved before it is sent.
 */
export function createEntries(deps: EntryDeps) {
  const { records } = deps;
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
      const { packs, entry } = offerOf(game);
      const backing = await deps.backing(packs);
      if (backing === undefined) return refused("EntriesClosed");
      if (backing < entry * 2n) return refused("PoolCannotBackRoom");
    }
    // Asking again gives the same transaction, so nobody else's asking can spoil the one a Player is signing.
    const given = records.entry(game.room, seat, kind);
    if (given && (await deps.signable(given.lastValid)))
      return { transaction: given.issued, entry: game.terms.entry, kind };
    const { transaction, lastValid } = await deps.build(game, kind, seat);
    records.issue(game.room, seat, kind, base64(transaction), lastValid);
    return { transaction: base64(transaction), entry: game.terms.entry, kind };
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
    let bytes: Uint8Array;
    let tx: ReturnType<ReturnType<typeof getTransactionDecoder>["decode"]>;
    try {
      bytes = new Uint8Array(Buffer.from(signed, "base64"));
      tx = getTransactionDecoder().decode(bytes);
    } catch {
      return refused("EntryChanged");
    }
    const kinds: EntryKind[] = seat === 0 ? ["open", "leave"] : ["join"];
    const given = kinds.flatMap((kind) => {
      const entry = records.entry(game.room, seat, kind);
      if (!entry) return [];
      return {
        kind,
        entry,
        verdict: walletAdditions(Buffer.from(entry.issued, "base64"), bytes, deps.network),
      };
    });
    const found = given.find(({ verdict }) => !("refused" in verdict));
    if (!found) {
      for (const { kind, entry, verdict } of given)
        if ("refused" in verdict)
          logMessageMismatch("ROOM_ENTRY_CHANGED", `${id} ${kind}`, entry.issued, bytes, verdict.refused);
      return refused("EntryChanged");
    }
    const signature = tx.signatures[wallet];
    if (
      !signature ||
      !(await verifySignature(await getPublicKeyFromAddress(wallet), signature, tx.messageBytes))
    ) {
      logMessageMismatch(
        "ROOM_ENTRY_UNSIGNED",
        `${id} ${found.kind}`,
        found.entry.issued,
        bytes,
        "not signed by the Player",
      );
      return refused("EntryChanged");
    }
    const { kind, entry } = found;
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
  return { issue, submit };
}
