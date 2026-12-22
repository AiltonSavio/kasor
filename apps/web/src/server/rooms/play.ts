import { findFundedAllocationAddress, findSlotAddress, packOfSeat, type SlotIndex } from "@kasor/sdk";
import { type Address, address } from "@solana/kit";
import { shortAddress } from "@/lib/accountMenu";
import { battleOwner, battleWinner, centsOf } from "@/lib/games/battle";
import type { GameEvidence } from "@/lib/games/board";
import type { BattleEnd, Play, PlayPack } from "@/lib/games/rooms";
import { within } from "@/lib/within";
import { buybackPrice } from "../packSplit/vaultValue";
import type { FundedRooms, Game } from "./records";
import { createRoomRunner, type RoomRunnerDeps, type Snapshot } from "./runner";
import type { HandedOver } from "./sales";

type Chain = RoomRunnerDeps["chain"];
type Machine = Pick<RoomRunnerDeps, "chain" | "vault">;
type Attempt = { signature: string; what?: string; lastValidBlockHeight: number };
type SlotRecord = Awaited<ReturnType<FundedRooms["store"]["read"]>>;
export type PlayDeps = {
  /** Unix milliseconds. */
  now(): number;
  records: FundedRooms;
  /** The room's chain and Vault. `attempt` is called with each transaction before it is sent. */
  machine(game: Game, attempt: (a: Attempt) => void): Promise<Machine>;
  /** The Card's insured value as the Vault signs it for the address holding the Card, or nothing when it does not agree. */
  signedValue(input: {
    holder: Address;
    card: Address;
    cents: number;
    /** The Pack's buyback share when it was reserved: the Vault signs the value times this share. */
    buybackBps?: number;
  }): Promise<number | undefined>;
  /** When a transaction became final, in Unix milliseconds. */
  landed(signature: string): Promise<number | "failed" | undefined>;
  /** When an account last changed, for a transaction this server has no receipt of. */
  moved(game: Game, index: SlotIndex): Promise<number | undefined>;
  outcome(signature: string, lastValid: number): Promise<"landed" | "dead" | "unknown">;
  send(wire: string): Promise<void>;
  record(game: GameEvidence): void;
  /** Whether the Card this Slot delivered has its checkout. */
  recorded(room: string, slot: SlotIndex): Promise<boolean>;
  /** Opens the checkout a delivered Card is sold through, once. */
  handedOver(card: HandedOver): Promise<void>;
  /** Frees the Seats of a room that ended with no game. */
  release(id: string): void;
  /** Frees the Seat of a second Player whose payment never landed. */
  vacate(id: string, player: string): void;
  /** Whoever has a Seat in the room beside its first Player. */
  guest(id: string, host: string): string | undefined;
  alert(event: string, detail: Record<string, unknown>): void;
};
const indices = [0, 1] as const;
const VALUE_WAIT_MS = 10_000;
/** The Vault signs a value only once it has seen the Card's new owner, so it is asked again this often, for this long. */
const VALUE_AGAIN_MS = 15_000;
const VALUE_GIVE_UP_MS = 60 * 60_000;
/** A transaction known to have landed gets this server's time when the network does not give its own by then. */
const LANDED_TIME_MS = 60_000;
/** The Vault pays back a Pack that was never opened, in its own time. It is looked for this often, for this long. */
const REFUND_AGAIN_MS = 60_000;
const REFUND_GIVE_UP_MS = 3 * 24 * 60 * 60_000;

async function addresses({ room, roomId }: Game) {
  const [first, second, proof] = await Promise.all([
    findSlotAddress(room, 0),
    findSlotAddress(room, 1),
    findFundedAllocationAddress(roomId),
  ]);
  return { slots: [first, second] as const, proof };
}
/** Money still in the room's own accounts, or owed to a Player. */
const pending = (s: Snapshot) =>
  !!s.room &&
  (s.vault > s.room.reserveLeft || s.room.owed.some((n) => n > 0n) || s.balances.some((n) => n > 0n));
/** Every Card is with its Player, or its price is, or both Entries are back. A paid-back Player may sign their Card away. */
const over = new Set(["Delivered", "Compensated", "GivenUp", "Released"]);
function settled(s: Snapshot) {
  if (!s.room || pending(s) || s.room.reserveLeft > 0n) return false;
  if (s.room.state === "Closed") return true;
  if (s.room.state === "Unwound") return s.room.slots.every((slot) => slot.state !== "Held");
  return s.room.slots.every((slot) => over.has(slot.state));
}

export function createPlay(deps: PlayDeps, options: { open?: boolean; battles?: boolean } = {}) {
  const { records } = deps;
  const machines = new Map<Address, Promise<Machine>>();
  /** Each room's last reading, with the second it was asked for: an old one says nothing about what landed since. */
  const seen = new Map<Address, { snapshot: Snapshot; clock: bigint }>();
  const busy = new Set<string>();
  const said = new Set<string>();
  const askAgainAt = new Map<string, number>();
  /** The Slots whose Card has its checkout. */
  const opened = new Set<string>();
  /** When a delivered Card's checkout could first not be opened. */
  const missed = new Map<string, number>();
  function alert(event: string, detail: Record<string, unknown>) {
    const text = `${event} ${JSON.stringify(detail)}`;
    if (said.has(text)) return;
    said.add(text);
    deps.alert(event, detail);
  }

  /** Keeps the Card's value once the Vault's signature agrees with what it stated when the Pack was opened. */
  async function checked(
    { id, room }: Game,
    index: SlotIndex,
    { card, holder, vault }: { card: Address; holder: Address; vault: Machine["vault"] },
  ) {
    const record = await records.store.read(room, index);
    if (record.checkedCents !== undefined) return;
    const receipt = record.receipt ?? (record.order && (await vault.openPack(record.order.memo)));
    if (!receipt || receipt.card !== card) return;
    if (!record.receipt) await records.store.save(room, index, { ...record, receipt });
    const cents =
      receipt.cents === undefined
        ? undefined
        : await deps.signedValue({
            holder,
            card,
            cents: receipt.cents,
            buybackBps: records.shares(id)?.[index],
          });
    if (cents === undefined) throw new Error("No agreed value");
    await records.store.save(room, index, { ...record, receipt, checkedCents: cents });
  }
  const value = (game: Game, index: SlotIndex, input: Parameters<typeof checked>[2]) =>
    within(VALUE_WAIT_MS, checked(game, index, input), "the Vault's signed value took too long").catch(
      (error) => {
        console.warn("room value not signed yet", game.id, index, String(error));
      },
    );

  /** The room's chain and Vault, refused to a server that no longer holds the room. */
  function machineOf(game: Game) {
    const { room } = game;
    let machine = machines.get(room);
    if (!machine) {
      machine = build(game);
      machines.set(room, machine);
      machine.catch(() => machines.delete(room));
    }
    return machine;
  }
  async function build(game: Game): Promise<Machine> {
    const { room } = game;
    const { chain, vault } = await deps.machine(game, ({ signature, what = "", lastValidBlockHeight }) => {
      records.held(room);
      records.sending(room, { signature, what, lastValid: lastValidBlockHeight });
    });
    const quoted = new Map<string, number>();
    return {
      vault: {
        ...vault,
        async cardQuote(ask) {
          const key = `${ask.card}/${ask.holder}`;
          if (deps.now() < (quoted.get(key) ?? 0) + VALUE_AGAIN_MS) return;
          quoted.set(key, deps.now());
          return vault.cardQuote(ask);
        },
        async generatePack(slot, code) {
          records.held(room);
          return vault.generatePack(slot, code);
        },
        openPack(memo) {
          records.held(room);
          return vault.openPack(memo);
        },
      },
      chain,
    };
  }
  async function runner(game: Game) {
    const { chain, vault } = await machineOf(game);
    return createRoomRunner(
      {
        chain,
        vault,
        store: records.store,
        now: () => BigInt(Math.floor(deps.now() / 1000)),
        alert: (_, index, reason, card) => alert("room", { room: game.id, index, reason, card }),
      },
      options,
    );
  }
  async function read(game: Game, chain?: Chain) {
    const from = chain ?? (await machineOf(game)).chain;
    const clock = BigInt(Math.floor(deps.now() / 1000));
    const snapshot = await from.read(game.room);
    seen.set(game.room, { snapshot, clock });
    return snapshot;
  }

  /** Learns when each transaction became final, and forgets those that failed or can no longer land. */
  async function settleReceipts({ id, room }: Game) {
    const open = records.receipts(room).filter((r) => r.landed === undefined);
    await Promise.all(
      open.map(async ({ signature, lastValid, at }) => {
        try {
          const landed = await deps.landed(signature);
          if (typeof landed === "number") records.landed(signature, landed);
          else {
            const outcome = landed === "failed" ? "dead" : await deps.outcome(signature, lastValid);
            if (outcome === "dead") records.dropReceipt(signature);
            if (outcome === "landed" && deps.now() - at > LANDED_TIME_MS)
              records.landed(signature, deps.now());
          }
        } catch (error) {
          alert("room-history", { room: id, reason: String(error) });
        }
      }),
    );
  }
  /** Sends again what a Player signed and the room does not show yet. The room's own state always comes first. */
  async function entries(game: Game, chain: Chain, { room: before }: Snapshot) {
    const { id, room } = game;
    const waiting = before
      ? ([
          [1, "join"],
          [0, "leave"],
        ] as const)
      : ([[0, "open"]] as const);
    for (const [seat, kind] of waiting) {
      const entry = records.entry(room, seat, kind);
      if (!entry?.signature || !entry.signed) continue;
      try {
        const outcome = await deps.outcome(entry.signature, entry.lastValid);
        if (outcome === "unknown") await deps.send(entry.signed).catch(() => {});
        if (outcome !== "dead") continue;
        const { room: after } = await read(game, chain);
        if (after && (kind === "open" || (kind === "join" && after.state !== "Open"))) continue;
        records.dropEntry(room, seat, kind, entry.signature);
        if (kind === "join") {
          records.seat(id);
          deps.vacate(id, game.seats[1].player);
        } else if (kind === "open") deps.release(id);
      } catch (error) {
        alert("room-history", { room: id, reason: String(error) });
      }
    }
  }
  /** Frees a second Seat no payment came for: its server stopped before the payment was saved. */
  async function lone({ id, room, seats }: Game) {
    if (!deps.guest(id, seats[0].player)) return;
    // A payment being taken right now holds the room, so this waits for it.
    await records.store.exclusive(room, async () => {
      const guest = deps.guest(id, seats[0].player);
      if (!guest || records.entry(room, 1, "join")?.signature) return;
      records.seat(id);
      deps.vacate(id, guest);
    });
  }
  /** When the Card left the room's hands, or its price reached the Player. */
  async function settledAt(game: Game, index: SlotIndex, seat: SlotIndex) {
    const names = [`deliver${index}`, `send${index}`, `owed${seat}`];
    const own = records.receipts(game.room).filter((r) => names.includes(r.what));
    const times = own.map((r) => r.landed).filter((at) => at !== undefined);
    if (times.length) return Math.max(...times);
    return own.length ? undefined : deps.moved(game, index);
  }
  /** Keeps the Vault's answer for a Card this server did not open itself: a Player finished its Battle without it. */
  async function named(game: Game, slot: SlotIndex, card: Address) {
    const { vault } = await machineOf(game);
    await records.store.exclusive(game.room, async () => {
      const record = await records.store.read(game.room, slot);
      if (record.receipt || !record.order) return;
      const receipt = await vault.openPack(record.order.memo).catch(() => undefined);
      if (receipt?.card === card) await records.store.save(game.room, slot, { ...record, receipt });
    });
  }
  /** Opens each delivered Card's checkout, once. False while one is still to be opened. */
  async function sales(game: Game, { room, allocation }: Snapshot) {
    if (!room) return true;
    const { chain } = await machineOf(game);
    const winner = battleWinner(room, BigInt(Math.floor(deps.now() / 1000)));
    const battle = game.terms.mode === "battle";
    for (const slot of indices) {
      const { state, card } = room.slots[slot];
      const key = `${game.id}:${slot}`;
      if (state !== "Delivered" || opened.has(key)) continue;
      if (battle && winner === undefined) continue;
      const since = missed.get(key) ?? deps.now();
      missed.set(key, since);
      if (deps.now() - since > VALUE_GIVE_UP_MS) {
        opened.add(key); // the next start tries again
        alert("room-card-without-checkout", { room: game.id, slot, card });
        continue;
      }
      const seat = winner === undefined ? packOfSeat(allocation?.bit ?? 0, slot) : battleOwner(winner, slot);
      try {
        const [at, held] = await Promise.all([settledAt(game, slot, seat), chain.location(card)]);
        // An index that trails the chain still shows the Card in the room.
        if (at === undefined || !held || held.owner === (await findSlotAddress(game.room, slot))) continue;
        // A Player may have had a held Card sent to another wallet, or sold it already: only a holder can sell it.
        const holds = held.owner === game.seats[seat].player;
        await named(game, slot, card);
        await deps.handedOver({ game, slot, seat, card, holds, at });
        opened.add(key);
      } catch (error) {
        alert("room-card-checkout", { room: game.id, slot, reason: String(error) });
      }
    }
    return indices.every(
      (slot) => room.slots[slot].state !== "Delivered" || opened.has(`${game.id}:${slot}`),
    );
  }
  /** Opens the checkouts of Cards delivered before this server could. False while one is still to be opened. */
  async function pastSales() {
    let all = true;
    for (const game of records.finished()) {
      try {
        const done = await Promise.all(indices.map((slot) => deps.recorded(game.id, slot)));
        if (!done.every(Boolean) && !(await sales(game, await read(game)))) all = false;
      } catch (error) {
        all = false;
        alert("room-card-checkout", { room: game.id, reason: String(error) });
      }
    }
    return all;
  }
  /**
   * The insured value behind the price a Battle's Card was signed at: what the Vault stated, when that gives the signed
   * price at the Pack's buyback share. The Leaderboard adds insured values, never prices.
   */
  async function insuredAt(game: Game, slot: SlotIndex, card: Address, price: bigint) {
    const share = records.shares(game.id)?.[slot] ?? 10_000;
    if (share === 10_000) return centsOf(price);
    await named(game, slot, card);
    const stated = (await records.store.read(game.room, slot)).receipt?.cents;
    return stated !== undefined && buybackPrice(stated, share) === price ? stated : null;
  }
  /** A Battle's two pulls, each for the Seat that opened it, with the values the program holds. */
  async function battlePulls(game: Game, room: NonNullable<Snapshot["room"]>) {
    const winner = battleWinner(room, BigInt(Math.floor(deps.now() / 1000)));
    if (winner === undefined) return;
    const times: number[] = [];
    const pulls: GameEvidence["pulls"] = [];
    for (const index of indices) {
      const at = await settledAt(game, index, battleOwner(winner, index));
      if (at === undefined) return;
      times.push(at);
      const { state, memo, card } = room.slots[index];
      const delivered = state === "Delivered";
      const { mint } = game.seats[index];
      const value = room.values?.[index] || undefined;
      const cents = value ? await insuredAt(game, index, card, value) : null;
      pulls.push({
        index,
        seat: index,
        mint,
        symbol: shortAddress(mint),
        order: memo.split(":")[0],
        card: delivered || value ? card : "",
        insuredCents: cents,
        checkedCents: cents,
        state: delivered ? "verified" : "compensated",
      });
    }
    const undecided = winner === "none" ? { undecided: true as const } : {};
    return { ...undecided, unwound: false, handoverMs: Math.max(...times), pulls };
  }
  async function evidence(game: Game, s: Snapshot): Promise<GameEvidence | undefined> {
    const battle = game.terms.mode === "battle";
    const base = {
      network: game.terms.network,
      kind: battle ? ("battle" as const) : ("mystery" as const),
      id: game.id,
      fixture: false,
      invalidated: false,
    };
    if (!s.room || s.room.state === "Unwound") return { ...base, unwound: true, handoverMs: null, pulls: [] };
    if (battle) {
      const pulls = await battlePulls(game, s.room);
      return pulls && { ...base, ...pulls };
    }
    const bit = s.allocation?.bit ?? 0;
    const { slots } = s.room;
    const times: number[] = [];
    const pulls: GameEvidence["pulls"] = [];
    for (const index of indices) {
      const seat = packOfSeat(bit, index);
      const at = await settledAt(game, index, seat);
      if (at === undefined) return;
      times.push(at);
      const delivered = slots[index].state === "Delivered";
      const { mint, player } = game.seats[seat];
      if (delivered)
        await records.store.exclusive(game.room, async () => {
          const { vault } = await machineOf(game);
          await value(game, index, { card: slots[index].card, holder: address(player), vault });
        });
      const { receipt, checkedCents } = await records.store.read(game.room, index);
      pulls.push({
        index,
        seat,
        mint,
        symbol: shortAddress(mint), // the screen shows the token's own symbol where it can read one
        order: slots[index].memo.split(":")[0],
        card: delivered ? slots[index].card : "",
        insuredCents: delivered ? (receipt?.cents ?? null) : null,
        checkedCents: delivered ? (checkedCents ?? null) : null,
        state: delivered ? "verified" : "compensated",
      });
    }
    return { ...base, unwound: false, handoverMs: Math.max(...times), pulls };
  }

  /** Whether the Vault may still sign a value this finished game lacks. */
  function awaitsValue({ id, kind, undecided, handoverMs, pulls }: GameEvidence) {
    if (undecided) return false; // a Battle's prices came before its Cards, or never
    // A decided Battle counts a Card that never came too.
    const counts = (p: (typeof pulls)[number]) => p.state === "verified" || (kind === "battle" && !!p.card);
    const missing = pulls.filter((p) => counts(p) && p.checkedCents === null);
    if (!missing.length || handoverMs === null) return false;
    if (deps.now() - handoverMs < VALUE_GIVE_UP_MS) return true;
    alert("room-value-unverified", { room: id, cards: missing.map((p) => p.card) });
    return false;
  }
  /** Whether the Vault may still pay a Slot back for a Pack nobody got a Card from. */
  async function awaitsRefund(game: Game, { room }: Snapshot) {
    const missing: SlotIndex[] = [];
    for (const i of indices) {
      const state = room?.slots[i].state;
      const unanswered = state === "Compensated" || state === "GivenUp" || state === "Paid";
      if (unanswered && !(await records.store.read(game.room, i)).refunded) missing.push(i);
    }
    if (!missing.length) return false;
    if (deps.now() - game.created < REFUND_GIVE_UP_MS) return true;
    alert("room-pack-refund-missing", {
      room: game.id,
      orders: missing.map((i) => room?.slots[i].memo.split(":")[0]),
    });
    return false;
  }
  /** Puts a finished game on the Leaderboard. A swap made after it was scored does not change what it says. */
  async function score(game: Game, snapshot: Snapshot) {
    const final = await evidence(game, snapshot);
    if (!final) return;
    try {
      deps.record(final);
    } catch (error) {
      if (!game.done || !String(error).includes("Conflicting original pull")) throw error;
      alert("room-evidence-changed", { room: game.id, reason: String(error) });
      return "closed" as const;
    }
    return awaitsValue(final) ? ("value" as const) : ("closed" as const);
  }
  async function advance(game: Game) {
    if (deps.now() < (askAgainAt.get(game.id) ?? 0)) return;
    const { chain } = await machineOf(game);
    let snapshot = await read(game, chain);
    if (!snapshot.room || snapshot.room.state === "Open" || snapshot.room.state === "Closed")
      await entries(game, chain, snapshot);
    if (snapshot.room?.state === "Open") await lone(game);
    // A finished room is still stepped while a Pack's refund, or a Card nobody is owed, may yet arrive.
    if (snapshot.room && (!settled(snapshot) || (await awaitsRefund(game, snapshot)))) {
      let failure: unknown;
      await (await runner(game)).step(game.roomId).catch((error) => {
        failure = error;
      });
      snapshot = await read(game, chain);
      if (failure)
        alert("room-step", { room: game.id, state: snapshot.room?.state, reason: String(failure) });
    }
    await settleReceipts(game);
    const sold = await sales(game, snapshot);
    if (!settled(snapshot)) return;
    if (snapshot.room?.state === "Closed") deps.release(game.id);
    else {
      const scored = await score(game, snapshot);
      if (!scored) return;
      records.finish(game.id);
      const refund = await awaitsRefund(game, snapshot);
      if (scored === "value" || refund || !sold) {
        askAgainAt.set(
          game.id,
          deps.now() + (scored === "value" || !sold ? VALUE_AGAIN_MS : REFUND_AGAIN_MS),
        );
        return;
      }
    }
    askAgainAt.delete(game.id);
    records.settle(game.id);
  }
  /** Moves every unsettled room one step. A room still busy with its last step is left to it. */
  async function tick() {
    await Promise.all(
      records.unsettled().map(async (game) => {
        if (busy.has(game.id)) return;
        busy.add(game.id);
        try {
          await advance(game);
        } catch (error) {
          alert("room-stuck", { room: game.id, reason: String(error) });
        } finally {
          busy.delete(game.id);
        }
      }),
    );
  }

  async function view(id: string): Promise<Play | undefined> {
    const game = records.game(id);
    if (!game) return;
    if (!seen.has(game.room) && records.started(id)) await read(game);
    const { snapshot, clock = 0n } = seen.get(game.room) ?? {};
    const slots = await Promise.all(indices.map((i) => records.store.read(game.room, i)));
    const { proof } = await addresses(game);
    return playOf(records.game(id) ?? game, snapshot, [slots[0], slots[1]], records, {
      proof,
      clock,
    });
  }
  return { tick, view, runner, read, pastSales };
}
export type RoomPlay = ReturnType<typeof createPlay>;

function battleValues({ values = [0n, 0n] }: NonNullable<Snapshot["room"]>): BattleEnd["values"] {
  const [first, second] = values.map((v) => (v > 0n ? String(v) : null));
  return [first, second];
}
const packStates = {
  Unpaid: "unpaid",
  Paid: "paid",
  Held: "held",
  Delivered: "delivered",
  Compensated: "compensated",
  GivenUp: "returned",
  Released: "returned",
} as const;
function playOf(
  game: Game,
  snapshot: Snapshot | undefined,
  slots: [SlotRecord, SlotRecord],
  records: FundedRooms,
  { proof, clock }: { proof: Address; clock: bigint },
): Play {
  const room = snapshot?.room;
  const battle = game.terms.mode === "battle";
  const winner = room && battleWinner(room, clock);
  const assigned = snapshot?.allocation?.state === "assigned";
  const bit = snapshot?.allocation?.bit ?? 0;
  /** Nothing of a Battle's Cards is told before the program holds both values: together they name the winner. */
  const told = battle ? winner !== undefined : assigned;
  const seatOf = (i: SlotIndex) => (battle ? i : packOfSeat(bit, i));
  const sent = (seat: SlotIndex, kind: "open" | "join") =>
    records.entry(game.room, seat, kind)?.signature ? ("sent" as const) : ("due" as const);
  function pack(i: SlotIndex): PlayPack {
    const slot = room?.slots[i];
    if (!slot) return { state: "unpaid" };
    const value = room.values?.[i] || undefined;
    // The Card the program wrote down with its value outweighs what the Vault said on opening.
    const said = slots[i].receipt;
    const receipt = value && said?.card !== slot.card ? undefined : said;
    const state = packStates[slot.state];
    const moved = state === "delivered" || state === "held" || !!value;
    // A Card is shown only once it is known whose it is.
    const known =
      told && (state !== "compensated" || !!value) && (receipt?.card ?? (moved ? slot.card : undefined));
    return {
      state: state === "paid" && known ? "opened" : state,
      ...(battle || assigned ? { seat: seatOf(i) } : {}),
      ...(known
        ? {
            card: {
              address: known,
              name: receipt?.name,
              image: receipt?.image,
              rarity: receipt?.rarity,
              cents: value ? centsOf(value) : receipt?.cents,
            },
          }
        : {}),
      ...(slot.memo ? { order: slot.memo.split(":")[0] } : {}),
      ...(slot.state === "Paid" ? { limit: Number(slot.limit) * 1000 } : {}),
    };
  }
  function stage(): Play["stage"] {
    if (!room) return "entry";
    if (room.state === "Open") return "joining";
    if (room.state === "Closed") return "refunded";
    if (room.state === "Locked") return "paying";
    if (room.state === "Unwound") return game.done ? "refunded" : "refunding";
    if (!battle && !assigned) return "assigning";
    return game.done ? "finished" : "opening";
  }
  const joined = !!room && room.state !== "Open" && room.state !== "Closed";
  const left = room?.state === "Closed" && !records.receipts(game.room).some(({ what }) => what === "expire");
  return {
    room: game.room,
    ...(snapshot?.allocation ? { proof } : {}),
    stage: stage(),
    entries: [room ? "paid" : sent(0, "open"), joined ? "paid" : sent(1, "join")],
    ...(room?.state === "Open" && records.entry(game.room, 0, "leave")?.signature ? { leaving: true } : {}),
    ...(room?.state === "Open" ? { cutoff: Number(room.joinCutoff) * 1000 } : {}),
    packs: [pack(0), pack(1)],
    ...(room && winner !== undefined ? { battle: { winner, values: battleValues(room) } } : {}),
    receipts: [
      ...(["open", "join", "leave"] as const).flatMap((what) => {
        const signature = records.entry(game.room, what === "join" ? 1 : 0, what)?.signature;
        return signature && (what === "open" ? room : what === "join" ? joined : left)
          ? [{ what, signature }]
          : [];
      }),
      ...records
        .receipts(game.room)
        .filter((r) => r.landed !== undefined)
        // A value's own transaction would tell it before the other one is in.
        .filter(({ what }) => told || room?.state !== "Battle" || what.startsWith("pay"))
        .map(({ what, signature }) => ({ what, signature })),
    ],
  };
}
