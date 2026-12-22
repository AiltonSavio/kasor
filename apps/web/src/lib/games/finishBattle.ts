// A Pack Battle finished from a Player's own browser, when Kasor's room server does not. The rooms program lets anyone bring
// the two signed prices and send the Cards to the winner, and refuses whatever was done already, so this can run beside it.
import {
  decodeRoom,
  type FundedRoom,
  findRoomAddress,
  KASOR_ROOMS_PROGRAM_ADDRESS,
  type SlotIndex,
} from "@kasor/sdk";
import { type Address, createNoopSigner, type Instruction } from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import { fromBase64 } from "../base64";
import { TransactionTooLarge } from "../txs";
import { battleLate, battleOwner, battleWinner, valueCutoff } from "./battle";
import {
  type CardQuote,
  cardInstruction,
  locateCard,
  priceInstructions,
  ROOM_UNITS,
  roomAddresses,
} from "./roomCards";
import type { RoomRpc } from "./roomRpc";
import type { BattleEnd } from "./rooms";

/** How long the Vault is given to open the Packs and sign both prices. */
const PRICES_MS = 60_000;
const AGAIN_MS = 4_000;
/** How long the network is given to show what it has just confirmed. */
const SHOWN_MS = 30_000;
/** An on-chain room refused before its first Entry gives its id to the next, so a room may be one of a few. */
const ATTEMPTS = [0, 1, 2, 3];
const indices = [0, 1] as const;

export type FinishStep = "opening" | "values" | "cards";
export type Finished = {
  winner: BattleEnd["winner"];
  room: FundedRoom;
  /** Slots whose Card is not there to send. Its winner is paid the Pack's price once the time for Cards is over. */
  missing: SlotIndex[];
};
export class FinishError extends Error {
  constructor(
    readonly reason: "too-late" | "not-open" | "no-room" | "no-sol",
    options?: ErrorOptions,
  ) {
    super(reason, options);
    this.name = "FinishError";
  }
}
export type FinishDeps = {
  /** Whose wallet signs. */
  player: Address;
  rpc: RoomRpc;
  read(): Promise<FundedRoom | undefined>;
  /** Opens a Slot's Pack and brings its signed price. Nothing while the Vault has none yet. */
  price(room: Address, index: SlotIndex): Promise<CardQuote | undefined>;
  /** Has the Player's wallet sign the instructions, and sends them. Resolves once they are confirmed. */
  submit(instructions: Instruction[]): Promise<unknown>;
  /** Unix seconds. */
  now(): bigint;
  pause(ms: number): Promise<void>;
  step(step: FinishStep): void;
};

/** What went wrong while reading is for the console: the Player is told only that the network was not read. */
const reading = <T>(work: Promise<T>) =>
  work.catch((cause) => {
    throw cause instanceof FinishError ? cause : new FinishError("no-room", { cause });
  });
const unsent = ({ slots, values }: FundedRoom) =>
  indices.filter((i) => slots[i].state === "Paid" && values[i] > 0n);
/** What a Player's transactions can change. */
const progress = ({ state, slots, values }: FundedRoom) =>
  [state, ...values, ...slots.map((s) => s.state)].join();

/** Whether this Player is offered to finish the Battle: it is late, and there is still a value or a Card to bring. */
export function finishable(room: FundedRoom, player: string, clock: bigint) {
  if (room.mode !== "battle" || room.state !== "Battle") return false;
  if (!room.seats.some((seat) => seat.player === player)) return false;
  if (!battleLate(room, clock)) return false;
  // Values are taken until the cutoff. The Cards of a Battle that has both can be sent until its Slots' limit.
  if (room.values.every((value) => value > 0n))
    return unsent(room).length > 0 && clock <= room.slots[0].limit;
  return clock <= valueCutoff(room);
}

export async function finishBattle(deps: FinishDeps): Promise<Finished> {
  const { rpc, read, now, submit, pause, step } = deps;
  const prices: [CardQuote?, CardQuote?] = [];
  const look = async () => (await reading(read())) ?? Promise.reject(new FinishError("no-room"));

  /** The prices still to bring, or the room itself once somebody else brought one. */
  async function pricesFor(room: FundedRoom, at: Address) {
    const due = indices.filter((i) => room.values[i] === 0n);
    const before = progress(room);
    for (let waited = 0; ; waited += AGAIN_MS) {
      await Promise.all(
        due.map(async (i) => {
          prices[i] ??= await reading(deps.price(at, i));
        }),
      );
      if (progress(await look()) !== before) return { changed: true as const };
      const ready = due.filter((i) => prices[i]);
      if (ready.length === due.length || waited >= PRICES_MS)
        return { ready, all: ready.length === due.length };
      await pause(AGAIN_MS);
    }
  }
  /** Signs and sends. A refusal is only passed on when the network still stands where it stood. */
  async function send(room: FundedRoom, instructions: Instruction[]) {
    const before = progress(room);
    try {
      await submit(instructions);
    } catch (error) {
      if (error instanceof TransactionTooLarge || progress(await look()) === before) throw error;
      return;
    }
    for (let waited = 0; waited < SHOWN_MS && progress(await look()) === before; waited += AGAIN_MS)
      await pause(AGAIN_MS);
  }
  async function bringValues(room: FundedRoom, at: Address) {
    if (now() > valueCutoff(room)) throw new FinishError("too-late");
    step("opening");
    const found = await pricesFor(room, at);
    if (found.changed) return;
    if (found.ready.length) {
      step("values");
      const list: Instruction[] = [getSetComputeUnitLimitInstruction({ units: ROOM_UNITS })];
      for (const index of found.ready) {
        const price = prices[index];
        if (price) list.push(...priceInstructions({ room: at, index, at: list.length }, price));
      }
      await send(room, list);
    }
    if (!found.all) throw new FinishError("not-open");
  }
  /** Sends the Cards that are there, and answers with the Slots whose Card is not. */
  async function sendCards(room: FundedRoom, winner: BattleEnd["winner"], caller: Address) {
    const at = await roomAddresses(room.room, room.parties.usdcMint);
    const missing: SlotIndex[] = [];
    const moves: Instruction[] = [];
    for (const index of unsent(room)) {
      const { card } = room.slots[index];
      const slot = index === 0 ? at.firstSlot : at.secondSlot;
      const location = await reading(locateCard(rpc, card));
      if (location?.owner !== slot) {
        missing.push(index);
        continue;
      }
      const recipient = room.seats[battleOwner(winner, index)].player;
      const args = { ...at, allocation: undefined, index, slot, caller: createNoopSigner(caller), card };
      moves.push(await reading(cardInstruction(rpc, { ...args, recipient }, location.standard, "deliver")));
    }
    if (!moves.length) return missing;
    step("cards");
    const limited = (list: Instruction[]) => [
      getSetComputeUnitLimitInstruction({ units: ROOM_UNITS * list.length }),
      ...list,
    ];
    await send(room, limited(moves)).catch((error) => {
      if (!(error instanceof TransactionTooLarge) || moves.length === 1) throw error;
      return send(room, limited(moves.slice(0, 1)));
    });
  }

  for (;;) {
    const room = await look();
    const winner = battleWinner(room, now());
    if (winner === undefined) await bringValues(room, await findRoomAddress(room.room));
    else {
      const missing = winner === "none" ? [] : await sendCards(room, winner, deps.player);
      if (missing) return { winner, room, missing };
    }
  }
}

/** The ids a room may have on chain, the first being its own. */
export const roomIdsOf = (id: string) =>
  Promise.all(
    ATTEMPTS.map(async (attempt) => {
      if (attempt === 0) return Uint8Array.from(id.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
      const text = new TextEncoder().encode(`${id}:${attempt}`);
      return new Uint8Array(await crypto.subtle.digest("SHA-256", text));
    }),
  );

/** A room's Battle as the network holds it, read without Kasor's server. */
export async function readBattle(rpc: RoomRpc, id: string): Promise<FundedRoom | undefined> {
  if (!/^[a-f0-9]{64}$/.test(id)) return;
  const keys = await Promise.all((await roomIdsOf(id)).map((bytes) => findRoomAddress(bytes)));
  const { value } = (await rpc("getMultipleAccounts", [
    keys,
    { commitment: "confirmed", encoding: "base64" },
  ])) as { value: ({ owner: string; data: [string, string] } | null)[] };
  return value
    .flatMap((a) => (a?.owner === KASOR_ROOMS_PROGRAM_ADDRESS ? [decodeRoom(fromBase64(a.data[0]))] : []))
    .find(({ mode, state }) => mode === "battle" && state === "Battle");
}
