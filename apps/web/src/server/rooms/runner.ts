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
import { battleOwner, battleWinner, valueCutoff } from "./battle";
import { FUNDED_ROOMS_OPEN, PACK_BATTLES_OPEN } from "./gate";

export { FUNDED_ROOMS_OPEN };

type Pair<T> = [T, T];
type Id = ReadonlyUint8Array;
type Index = SlotIndex;
export type Order = { transaction: string; memo: string; payMemo: string };
export type Offer = { roomId: Id; first: RoomSeat; packs: Pair<RoomPack>; entry: bigint; mode?: "battle" };
export type RoomView = Pick<
  FundedRoom,
  | "room"
  | "seats"
  | "packs"
  | "parties"
  | "joinCutoff"
  | "orderCutoff"
  | "requestCutoff"
  | "reserveLeft"
  | "entry"
  | "owed"
> & {
  state: FundedRoom["state"] | "Battle";
  slots: Pair<Pick<FundedRoom["slots"][number], "state" | "memo" | "limit" | "card" | "standard">>;
  mode?: "battle";
  /** A Battle's two values as the program holds them, in USDC base units. Zero is none. */
  values?: Pair<bigint>;
};
export type Result = Pick<Allocation, "state" | "bit"> & {
  terms: Pick<Allocation["terms"], "kind" | "room" | "cutoff">;
};
export type Snapshot = { room?: RoomView; allocation?: Result; balances: Pair<bigint>; vault: bigint };
export type Receipt = {
  card: Address;
  signature: string;
  name?: string;
  image?: string;
  rarity?: string;
  /** The insured value the Vault stated when it opened the Pack. */
  cents?: number;
};
export type Delivery = { card: Address; transaction: unknown };
/** The Vault's signed price for the Card a Pack gave, wherever that Card is. */
export type CardQuote = {
  card: Address;
  holder: Address;
  destination: Address;
  price: bigint;
  expiresAt: number;
  quoteId: string;
  /** The Ed25519 instruction's data, in base64. */
  verification: string;
};
type Location = { owner: Address; standard: CardStandard };
type Card = { card: Address; standard: CardStandard };
type HeldCard = { card: Address; standard: "pnft" | "legacy" };
function unusable(error: unknown) {
  return error instanceof Error && error.name === "RecipientAccountUnusable";
}
type Sent = Promise<string>;
export const PACK_ANSWER_FRESH_SECS = 120n;
type RecordForSlot = {
  requestedAt?: bigint;
  pack?: RoomPack;
  order?: Order;
  opening?: boolean;
  opened?: boolean;
  receipt?: Receipt;
  /** The insured value the Vault signed for the wallet that got the Card. */
  checkedCents?: number;
  /** The Vault paid the price of a Pack nobody got a Card from back into its Slot. */
  refunded?: boolean;
  /** A Battle's price, kept until the program has it. */
  signed?: CardQuote;
  /** The Vault's price did not name this Slot's Pack, so no new Battle is offered. */
  memoMismatch?: boolean;
};
type Recovery<T> = T | "absent" | "unknown";

/** Adapters must bound each dependency call so every promise settles within a finite timeout. */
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
    openPack(memo: string): Promise<Receipt | undefined> | Promise<void>;
    // Only a definitive absence permits another request. A timeout is unknown.
    generationStatus(slot: Address, code: string): Promise<Recovery<Order>>;
    openingStatus(memo: string): Promise<Recovery<"opened">>;
    /** Nothing when the Vault does not sign one now. Throws `QuoteMemoMismatch` when its price names another Pack. */
    cardQuote(input: { card: Address; holder: Address; memo: string }): Promise<CardQuote | undefined>;
  };
  chain: {
    // A single finalized snapshot, including both Slot accounts (zero if absent).
    read(room: Address): Promise<Snapshot>;
    delivery(slot: Address, memo: string, receipt?: Receipt): Promise<Delivery | undefined>;
    /** Whether the opening is final and sent the Card to anyone but the Slot. */
    strayed(slot: Address, memo: string, receipt: Receipt): Promise<boolean>;
    location(card: Address): Promise<Location | undefined>;
    openRoom(offer: Offer): Sent;
    joinRoom(room: Address, second: RoomSeat): Sent;
    expireRoom(room: Address): Sent;
    paySlot(room: Address, index: Index, order: Order): Sent;
    recordValue(room: Address, index: Index, price: CardQuote): Sent;
    requestRoomAssignment(room: Address): Sent;
    unwindRoom(room: Address, withAllocation: boolean): Sent;
    payOwed(room: Address, seat: Index): Sent;
    compensate(room: Address, index: Index): Sent;
    // `owner` is a Battle's Seat for the Slot. In a Mystery Pack Room the Assignment says it.
    deliver(room: Address, index: Index, card: Card, owner?: Index): Sent;
    release(room: Address, index: Index, card: Card, server: Address): Sent;
    hold(room: Address, index: Index, card: HeldCard, owner?: Index): Sent;
    sendHeld(room: Address, index: Index, card: HeldCard, recipient: Address): Sent;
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

export function createRoomRunner(
  { now, alert, store, vault, chain }: RoomRunnerDeps,
  options: { open?: boolean; battles?: boolean } = {},
) {
  async function prepare(room: Address, i: Index, pack: RoomPack) {
    const record = await store.read(room, i);
    if (record.pack && (record.pack.code !== pack.code || record.pack.price !== pack.price))
      fail("PackChanged");
    if (
      record.pack &&
      (record.requestedAt === undefined || now() - record.requestedAt > PACK_ANSWER_FRESH_SECS)
    )
      fail("PackAnswerStale");
    if (record.order) return record.requestedAt;
    const slot = await findSlotAddress(room, i);
    const previous = record.pack ? await vault.generationStatus(slot, pack.code) : "absent";
    if (previous === "unknown") fail("PackRequestUncertain");
    const requestedAt = previous === "absent" ? now() : record.requestedAt;
    await store.save(room, i, { pack, requestedAt });
    const order = previous === "absent" ? await vault.generatePack(slot, pack.code) : previous;
    if (!order.transaction || !order.memo || !order.payMemo?.startsWith(`${order.memo}:open:`))
      fail("InvalidPackAnswer");
    await store.save(room, i, { pack, order, requestedAt });
    return requestedAt;
  }
  async function requestPacks(room: Address, offer: Offer) {
    let oldest: bigint | undefined;
    for (const i of indices) {
      const at = await prepare(room, i, offer.packs[i]);
      if (at === undefined) fail("PackAnswerStale");
      if (oldest === undefined || at < oldest) oldest = at;
    }
    if (oldest === undefined) fail("PackAnswerStale");
    if (offer.mode === "battle") {
      const terms = [];
      for (const i of indices) {
        const { payMemo = "" } = (await store.read(room, i)).order ?? {};
        terms.push(payMemo.slice(payMemo.indexOf(":")));
      }
      if (terms[0] !== terms[1]) {
        alert(room, 1, "PackTermsDiffer");
        fail("PackTermsDiffer");
      }
    }
    const until = oldest + PACK_ANSWER_FRESH_SECS;
    if (now() > until) fail("PackAnswerStale");
    return until;
  }
  function checkOpen({ mode }: Offer) {
    if (!(options.open ?? FUNDED_ROOMS_OPEN)) fail("FundedRoomsClosed");
    if (mode === "battle" && !(options.battles ?? PACK_BATTLES_OPEN)) fail("PackBattlesClosed");
  }
  /** Asks the Vault for both Packs, once, and answers until when the first Entry may still open the room with them. */
  async function reserve(offer: Offer) {
    checkOpen(offer);
    const room = await findRoomAddress(offer.roomId);
    return store.exclusive(room, () => requestPacks(room, offer));
  }
  async function create(offer: Offer) {
    checkOpen(offer);
    const room = await findRoomAddress(offer.roomId);
    return store.exclusive(room, async () => {
      if ((await chain.read(room)).room) return;
      await requestPacks(room, offer);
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
    let receipt: Receipt | undefined;
    try {
      receipt = (await vault.openPack(memo)) || undefined;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "PackPaymentNotSeen") throw error;
      await store.save(room, i, { ...record, opening: false });
      return false;
    }
    await store.save(room, i, { ...record, opened: true, receipt });
    return true;
  }
  function packOf(payMemo: string) {
    const memo = payMemo.split(":")[0];
    if (!memo || !payMemo.startsWith(`${memo}:open:`)) fail("InvalidSlotMemo");
    return memo;
  }
  /** Whether the Vault itself sent this Pack's Card to its Slot. */
  function proven(room: Address, r: RoomView, i: Index, wallet: Address, card: Address, delivery?: Delivery) {
    const memo = packOf(r.slots[i].memo);
    const wanted = { memo, card, wallet, feePayer: r.parties.vaultSigner };
    if (delivery && checkDelivery(delivery.transaction, wanted).ok) return true;
    alert(room, i, "UnprovenDelivery", card);
    return false;
  }
  /** Sends a Slot's Card on. One the owner's own token account refuses is kept for them. */
  async function deliver(room: Address, limit: bigint, i: Index, { card, standard }: Card, owner?: Index) {
    try {
      await chain.deliver(room, i, { card, standard }, owner);
    } catch (error) {
      if (!unusable(error) || (standard !== "pnft" && standard !== "legacy")) throw error;
      if (now() <= limit) await chain.hold(room, i, { card, standard }, owner);
    }
  }
  /** Brings the program the Vault's price for this Pack's Card, asking for a new one each time and keeping the last. */
  async function submitValue(
    room: Address,
    i: Index,
    ask: { card: Address; memo: string; final: boolean },
    holder?: Address,
  ) {
    const record = await store.read(room, i);
    let signed: CardQuote | undefined;
    try {
      signed = holder && (await vault.cardQuote({ card: ask.card, memo: ask.memo, holder }));
    } catch (error) {
      const mismatch = error instanceof Error && error.name === "QuoteMemoMismatch";
      // Before the opening is final the Vault may still answer for the Card's earlier Pack.
      if (mismatch && ask.final) {
        await store.save(room, i, { ...record, memoMismatch: true });
        alert(room, i, "QuoteMemoMismatch", ask.card);
      } else if (!mismatch && !record.signed) throw error;
    }
    if (signed) await store.save(room, i, { ...record, signed });
    const price = signed ?? record.signed;
    if (price) await chain.recordValue(room, i, price);
  }
  /** One paid Slot of a Battle: open its Pack, bring its value, then send its Card to whoever the values say. */
  async function battleSlot(room: Address, r: RoomView, i: Index) {
    const slot = await findSlotAddress(room, i);
    const memo = packOf(r.slots[i].memo);
    const { receipt, opened, ...record } = await store.read(room, i);
    const delivery = await chain.delivery(slot, memo, receipt);
    const strayed = !delivery && !!receipt && (await chain.strayed(slot, memo, receipt));
    if (strayed) alert(room, i, "FirstRecipientNotSlot", receipt.card);
    const written = r.values?.[i] ? r.slots[i].card : undefined;
    const card = written ?? delivery?.card ?? receipt?.card;
    if (!card) {
      if (!opened) return open(room, i, memo);
      // The Pack is open and its answer was lost. The Vault gives the same one for the same memo.
      const again = (await vault.openPack(memo)) || undefined;
      if (again) await store.save(room, i, { ...record, opened, receipt: again });
      return false;
    }
    const location = await chain.location(card);
    const inSlot = location?.owner === slot;
    if (!inSlot && (written || delivery || strayed)) alert(room, i, "CardNotInSlot", card);
    const winner = battleWinner(r, now());
    if (!written && now() <= valueCutoff(r)) {
      await submitValue(room, i, { card, memo, final: !!delivery || strayed }, location?.owner);
      return true;
    }
    if (winner === undefined || !location || !inSlot) return false;
    if (!written && !proven(room, r, i, slot, card, delivery)) return false;
    const { standard } = location;
    await deliver(room, r.slots[i].limit, i, { card, standard }, battleOwner(winner, i));
    return true;
  }
  async function handover(room: Address, r: RoomView, i: Index, release: boolean) {
    const slot = await findSlotAddress(room, i);
    const memo = packOf(r.slots[i].memo);
    const delivery = await chain.delivery(slot, memo, (await store.read(room, i)).receipt);
    // A Pack nobody is assigned stays unopened: the Vault refunds its price to the Slot, and the sweep returns it.
    if (!delivery) return release ? false : open(room, i, memo);
    const { card } = delivery;
    const location = await chain.location(card);
    if (!location || location.owner !== slot) {
      alert(room, i, "CardNotInSlot", card);
      return false;
    }
    if (!proven(room, r, i, slot, card, delivery)) return false;
    const { standard } = location;
    if (release) await chain.release(room, i, { card, standard }, r.parties.server);
    else await deliver(room, r.slots[i].limit, i, { card, standard });
    return true;
  }
  async function sendHeld(room: Address, r: RoomView, i: Index, recipient: Address) {
    const { card, standard } = r.slots[i];
    if (standard !== "pnft" && standard !== "legacy") fail("NotTheHeldCard");
    try {
      await chain.sendHeld(room, i, { card, standard }, recipient);
    } catch (error) {
      if (!unusable(error)) throw error;
    }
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
          return second ? ("JoinTooLate" as const) : undefined;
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
      const winner = battleWinner(r, clock);
      async function advance(i: Index, r: RoomView) {
        const slot = r.slots[i];
        // Both of a Battle's prices can be owed to one Seat, so each turn pays its own number's Seat.
        const payee = r.mode === "battle" ? i : packOfSeat(bit, i);
        const seat = winner === undefined ? payee : battleOwner(winner, i);
        if (r.state === "Locked" && slot.state === "Unpaid") {
          const { order, pack } = await store.read(room, i);
          if (!order) fail("MissingPackAnswer");
          if (pack?.code !== r.packs[i].code || pack.price !== r.packs[i].price) fail("PackChanged");
          await chain.paySlot(room, i, order);
          return;
        }
        if ((assigned || r.state === "Battle") && slot.state === "Paid") {
          if (clock > slot.limit) {
            await chain.compensate(room, i);
            return;
          }
          if (await (assigned ? handover(room, r, i, false) : battleSlot(room, r, i))) return;
        }
        if ((assigned || winner !== undefined) && slot.state === "Held")
          await sendHeld(room, r, i, r.seats[seat].player);
        const actions: Promise<unknown>[] = [];
        if (r.owed[payee] > 0n) actions.push(chain.payOwed(room, payee).then(() => false));
        if (slot.state === "GivenUp" || (slot.state === "Paid" && r.state === "Unwound")) {
          actions.push(handover(room, r, i, true));
        }
        const results = await Promise.allSettled(actions);
        for (const result of results) if (result.status === "rejected") throw result.reason;
        if (results.some((result) => result.status === "fulfilled" && result.value)) return;
        if (balances[i] > 0n && (slot.state !== "Unpaid" || r.state === "Unwound" || r.state === "Closed")) {
          // A whole Pack's price is the Vault's refund. A smaller amount is somebody's stray transfer.
          if (slot.state !== "Unpaid" && balances[i] >= r.packs[i].price)
            await store.save(room, i, { ...(await store.read(room, i)), refunded: true });
          await chain.sweepSlot(room, i);
        }
      }
      // Finish the sibling even if the first transaction or Vault call lost its reply.
      const tasks: Promise<unknown>[] = indices.map((i) => advance(i, r));
      if (balance > (r.state === "Open" ? r.entry : r.reserveLeft)) tasks.push(chain.sweepRoom(room));
      const results = await Promise.allSettled(tasks);
      for (const i of indices) {
        const result = results[i];
        if (result.status === "rejected")
          alert(room, i, result.reason instanceof Error ? result.reason.name : "SlotFailed");
      }
      for (const result of results) if (result.status === "rejected") throw result.reason;
    });
  }
  return { create, reserve, step };
}
