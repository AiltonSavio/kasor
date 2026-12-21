import {
  type Allocation,
  type CardStandard,
  type FundedRoom,
  findRoomAddress,
  findSlotAddress,
  packOfSeat,
  ROOM_KIND_FUNDED,
  type RoomPack,
  type RoomSeat,
  type SlotIndex,
} from "@kasor/sdk";
import type { Address, ReadonlyUint8Array } from "@solana/kit";
import { checkDelivery } from "../purchases/delivery";
import { FUNDED_ROOMS_OPEN } from "./gate";

export { FUNDED_ROOMS_OPEN };

type Pair<T> = [T, T];
type Id = ReadonlyUint8Array;
type Index = SlotIndex;
export type Order = { transaction: string; memo: string; payMemo: string };
export type Offer = { roomId: Id; first: RoomSeat; packs: Pair<RoomPack>; entry: bigint };
export type RoomView = Pick<
  FundedRoom,
  | "state"
  | "room"
  | "packs"
  | "parties"
  | "joinCutoff"
  | "orderCutoff"
  | "requestCutoff"
  | "held"
  | "entry"
  | "owed"
> & { slots: Pair<Pick<FundedRoom["slots"][number], "state" | "memo" | "limit">> };
export type Result = Pick<Allocation, "state" | "bit"> & {
  terms: Pick<Allocation["terms"], "kind" | "room" | "cutoff">;
};
export type Snapshot = { room?: RoomView; allocation?: Result; balances: Pair<bigint>; vault: bigint };
export type Delivery = { card: Address; transaction: unknown };
type Location = { owner: Address; standard: CardStandard };
type Core = { card: Address; standard: "core" };
type Sent = Promise<string>;
type RecordForSlot = { pack?: RoomPack; order?: Order; opening?: boolean; opened?: boolean };
type Recovery<T> = T | "absent" | "unknown";

export type RoomRunnerDeps = {
  now(): bigint;
  alert(room: Address, index: Index, reason: string, card?: Address): void;
  store: {
    // Serialize calls for a room, including creation. Writes survive callback failure.
    exclusive<T>(room: Address, run: () => Promise<T>): Promise<T>;
    read(room: Address, index: Index): Promise<RecordForSlot>;
    save(room: Address, index: Index, record: RecordForSlot): Promise<void>;
  };
  vault: {
    generatePack(slot: Address, code: string): Promise<Order>;
    openPack(memo: string): Promise<void>;
    // Only a definitive absence permits another request. A timeout is unknown.
    generationStatus(slot: Address, code: string): Promise<Recovery<Order>>;
    openingStatus(memo: string): Promise<Recovery<"opened">>;
  };
  chain: {
    // A single finalized snapshot, including both Slot accounts (zero if absent).
    read(room: Address): Promise<Snapshot>;
    delivery(slot: Address, memo: string): Promise<Delivery | undefined>;
    location(card: Address): Promise<Location | undefined>;
    openRoom(offer: Offer): Sent;
    joinRoom(room: Address, second: RoomSeat): Sent;
    expireRoom(room: Address): Sent;
    paySlot(room: Address, index: Index, order: Order): Sent;
    requestRoomAssignment(room: Address): Sent;
    unwindRoom(room: Address, withAllocation: boolean): Sent;
    payOwed(room: Address, seat: Index): Sent;
    compensate(room: Address, index: Index): Sent;
    deliverCore(room: Address, index: Index, card: Core): Sent;
    releaseCore(room: Address, index: Index, card: Core): Sent;
    sweepSlot(room: Address, index: Index): Sent;
    sweepRoom(room: Address): Sent;
  };
};
const indices = [0, 1] as const;
function fail(name: string): never {
  throw Object.assign(new Error(name), { name });
}
function same(a: Id, b: Id) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function createRoomRunner({ now, alert, store, vault, chain }: RoomRunnerDeps) {
  async function prepare(room: Address, i: Index, pack: RoomPack) {
    const record = await store.read(room, i);
    if (record.pack && (record.pack.code !== pack.code || record.pack.price !== pack.price))
      fail("PackChanged");
    if (record.order) return;
    const slot = await findSlotAddress(room, i);
    const previous = record.pack ? await vault.generationStatus(slot, pack.code) : "absent";
    if (previous === "unknown") fail("PackRequestUncertain");
    await store.save(room, i, { pack });
    const order = previous === "absent" ? await vault.generatePack(slot, pack.code) : previous;
    if (!order.transaction || !order.memo || !order.payMemo?.startsWith(`${order.memo}:open:`))
      fail("InvalidPackAnswer");
    await store.save(room, i, { pack, order });
  }
  async function create(offer: Offer) {
    if (!FUNDED_ROOMS_OPEN) fail("FundedRoomsClosed");
    const room = await findRoomAddress(offer.roomId);
    return store.exclusive(room, async () => {
      if ((await chain.read(room)).room) return;
      for (const i of indices) await prepare(room, i, offer.packs[i]);
      await chain.openRoom(offer);
    });
  }
  async function open(room: Address, i: Index, memo: string) {
    const record = await store.read(room, i);
    if (record.opened) return false;
    if (record.opening) {
      const status = await vault.openingStatus(memo);
      if (status === "unknown") fail("PackOpenUncertain");
      if (status === "opened") {
        await store.save(room, i, { ...record, opened: true });
        return false;
      }
    }
    await store.save(room, i, { ...record, opening: true });
    await vault.openPack(memo);
    await store.save(room, i, { ...record, opened: true });
    return true;
  }
  async function handover(room: Address, r: RoomView, i: Index, release: boolean) {
    const slot = await findSlotAddress(room, i);
    const payMemo = r.slots[i].memo;
    const memo = payMemo.split(":")[0];
    if (!memo || !payMemo.startsWith(`${memo}:open:`)) fail("InvalidSlotMemo");
    const delivery = await chain.delivery(slot, memo);
    if (!delivery) return release ? false : open(room, i, memo);
    const { card, transaction } = delivery;
    const location = await chain.location(card);
    if (!location || location.owner !== slot) {
      alert(room, i, "CardNotInSlot", card);
      return false;
    }
    if (location.standard !== "core") {
      alert(room, i, "UnsupportedCard", card);
      return false;
    }
    const check = checkDelivery(transaction, { memo, card, wallet: slot, feePayer: r.parties.vaultSigner });
    if (!check.ok) {
      alert(room, i, "UnprovenDelivery", card);
      return false;
    }
    const core: Core = { standard: location.standard, card };
    if (release) await chain.releaseCore(room, i, core);
    else await chain.deliverCore(room, i, core);
    return true;
  }
  async function step(roomId: Id, second?: RoomSeat) {
    const room = await findRoomAddress(roomId);
    return store.exclusive(room, async () => {
      const { room: r, allocation, balances, vault: balance } = await chain.read(room);
      if (!r) return;
      if (!same(r.room, roomId)) fail("WrongRoom");
      const clock = now();
      if (r.state === "Open") {
        if (clock > r.joinCutoff) {
          await chain.expireRoom(room);
          return;
        }
        if (second) {
          await chain.joinRoom(room, second);
          return;
        }
      }
      const unpaid = r.slots.some((s) => s.state === "Unpaid");
      if (r.state === "Locked") {
        if (clock > r.requestCutoff || (unpaid && clock > r.orderCutoff)) {
          await chain.unwindRoom(room, false);
          return;
        }
        if (!unpaid) {
          await chain.requestRoomAssignment(room);
          return;
        }
      }
      let bit: 0 | 1 = 0;
      if (r.state === "Requested") {
        if (!allocation || allocation.terms.kind !== ROOM_KIND_FUNDED || !same(allocation.terms.room, roomId))
          fail("WrongAllocation");
        if (allocation.state !== "assigned") {
          if (clock > allocation.terms.cutoff) {
            await chain.unwindRoom(room, true);
            return;
          }
        } else {
          if (allocation.bit !== 0 && allocation.bit !== 1) fail("InvalidAssignment");
          bit = allocation.bit;
        }
      }
      const assigned = r.state === "Requested" && allocation?.state === "assigned";
      async function advance(i: Index, r: RoomView) {
        const slot = r.slots[i];
        const seat = packOfSeat(bit, i);
        if (r.state === "Locked" && slot.state === "Unpaid") {
          const { order, pack } = await store.read(room, i);
          if (!order) fail("MissingPackAnswer");
          if (pack?.code !== r.packs[i].code || pack.price !== r.packs[i].price) fail("PackChanged");
          await chain.paySlot(room, i, order);
          return;
        }
        if (assigned && slot.state === "Paid") {
          if (clock > slot.limit) {
            await chain.compensate(room, i);
            return;
          }
          if (await handover(room, r, i, false)) return;
        }
        if (r.owed[seat] > 0n) {
          await chain.payOwed(room, seat);
          return;
        }
        if (slot.state === "GivenUp" || (slot.state === "Paid" && r.state === "Unwound")) {
          if (await handover(room, r, i, true)) return;
        }
        if (slot.state === "Compensated" && balances[i] === 0n) {
          const address = await findSlotAddress(room, i);
          const late = await chain.delivery(address, slot.memo.split(":")[0]);
          if (late) {
            const held = await chain.location(late.card);
            if (held?.owner === address && held.standard !== "core")
              alert(room, i, "UnsupportedCard", late.card);
          }
        }
        if (balances[i] > 0n && (slot.state !== "Unpaid" || r.state === "Unwound" || r.state === "Closed"))
          await chain.sweepSlot(room, i);
      }
      // Finish the sibling even if the first transaction or Vault call lost its reply.
      const errors: unknown[] = [];
      for (const i of indices) {
        try {
          await advance(i, r);
        } catch (error) {
          errors.push(error);
          alert(room, i, error instanceof Error ? error.name : "SlotFailed");
        }
      }
      if (balance > (r.state === "Open" ? r.entry : r.held)) await chain.sweepRoom(room);
      if (errors.length) throw errors[0];
    });
  }
  return { create, step };
}
