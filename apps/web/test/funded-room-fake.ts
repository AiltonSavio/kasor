import { isDeepStrictEqual } from "node:util";
import {
  BUBBLEGUM_PROGRAM_ADDRESS,
  type CardStandard,
  findCompressedCardAddress,
  findRoomAddress,
  findSlotAddress,
  MPL_CORE_PROGRAM_ADDRESS,
  type SlotIndex,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import { type Address, getAddressDecoder, getBase58Decoder } from "@solana/kit";
import type { CardQuote, Delivery, Offer, Order, RoomRunnerDeps, Snapshot } from "@/server/rooms/runner";

const key = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n));
export const parties = {
  server: key(4),
  usdcMint: key(5),
  vaultSigner: key(6),
  vaultTreasury: key(7),
  treasury: key(8),
  collection: key(9),
};
export const offer: Offer = {
  roomId: new Uint8Array(32).fill(17),
  first: { player: key(1), mint: key(11) },
  entry: 37500000n,
  packs: [
    { code: "eionepiece_25", price: 25000000n },
    { code: "eionepiece_50", price: 50000000n },
  ],
};
export const second = { player: key(2), mint: key(12) };
/** The same $25 Pack twice: each Entry is its price. */
export const battleOffer: Offer = {
  ...offer,
  mode: "battle",
  entry: 25000000n,
  packs: [offer.packs[0], offer.packs[0]],
};
const TERMS = `v1:c${"a".repeat(64)}`;
type I = SlotIndex;
/** What a Battle's Pack holds, once opened, and where its Card goes. */
type Pull = {
  price: bigint;
  /** The insured value the Vault states, in cents: the price itself at a 100% buyback. */
  cents?: number;
  standard: CardStandard;
  to: "slot" | "elsewhere" | "nowhere";
  signed: boolean;
};
export const elsewhere = key(77);
function error(name: string): never {
  throw Object.assign(new Error(name), { name });
}
function compressedTransfer(i: I) {
  const transfer = Buffer.alloc(20);
  transfer.set([0x77, 0x28, 0x06, 0xeb, 0xea, 0xdd, 0xf8, 0x31]);
  transfer.writeBigUInt64LE(BigInt(i), 8);
  transfer.writeUInt32LE(i, 16);
  return getBase58Decoder().decode(transfer);
}
/** The rooms program, the Vault and the money between them. It refuses what the program refuses. */
export async function fakeRoom(played: Offer = offer) {
  const battle = played.mode === "battle";
  const prices = played.packs.map((p) => p.price);
  const { entry } = played;
  const reserve = entry * 2n;
  const pulls: [Pull, Pull] = [
    { price: 31000000n, standard: "core", to: "slot", signed: true },
    { price: 22000000n, standard: "core", to: "slot", signed: true },
  ];
  const room = await findRoomAddress(offer.roomId);
  const slots = await Promise.all([findSlotAddress(room, 0), findSlotAddress(room, 1)]);
  const unusable = new Set<I>();
  const tree = key(40);
  const assets = await Promise.all([
    findCompressedCardAddress(tree, 0n),
    findCompressedCardAddress(tree, 1n),
  ]);
  const snapshot: Snapshot = { balances: [0n, 0n], vault: 0n };
  const cash = { players: [100000000n, 100000000n], pool: 300000000n, vault: 0n, reserved: 0n };
  const state = { clock: 100n, crash: "", uncertain: false, terms: [TERMS, TERMS], memoFormat: "buyback" };
  const effects: string[] = [];
  const alerts: string[] = [];
  const refused = new Set<string>();
  const orders = new Map<number, Order>();
  const opened = new Set<number>();
  const deliveries = new Map<number, Delivery>();
  const locations = new Map<Address, { standard: CardStandard; owner: Address }>();
  const records = new Map<string, Awaited<ReturnType<RoomRunnerDeps["store"]["read"]>>>();
  /** What the Vault signs: a change to any part of it is refused. */
  const signature = (i: I, q: Omit<CardQuote, "verification">) =>
    [`cc-${i}`, q.card, q.holder, q.destination, q.price, q.expiresAt, q.quoteId].join("/");
  const keyOf = (address: Address, index: I) => `${address}/${index}`;
  const current = () => snapshot.room ?? error("MissingRoom");
  /** A Battle's owner of Slot `i`: refused until both values are in or their time is over. */
  function battleOwner(i: I): I {
    const { state: at, values, slots } = current();
    if (at !== "Battle") error("RoomNotInBattle");
    const [a, b] = values ?? [0n, 0n];
    if (a && b) return a === b ? i : a > b ? 0 : 1;
    if (state.clock <= slots[0].limit - 3600n) error("NotDecided");
    return i;
  }
  const seat = (i: I) => (battle ? battleOwner(i) : (((snapshot.allocation?.bit ?? 0) ^ i) as I));
  function effect(name: string, run: () => void) {
    if (state.crash === "halted" || state.crash === `before ${name}`) {
      state.crash = "halted";
      error("Crash");
    }
    if (refused.has(name)) error("Refused");
    run();
    effects.push(name);
    if (state.crash === `after ${name}`) {
      state.crash = "halted";
      error("Crash");
    }
    return name;
  }
  function release(amount: bigint, apply: () => void) {
    if (current().reserveLeft < amount || cash.reserved < amount) error("ReserveSpent");
    apply();
    cash.reserved -= amount;
    current().reserveLeft -= amount;
    snapshot.vault -= amount;
  }
  function arrive(i: I, standard: CardStandard = "core", owner = slots[i], memo = orders.get(i)?.memo) {
    const card = standard === "compressed" ? assets[i] : key(30 + i);
    const token = standard === "pnft" || standard === "legacy";
    const transfer = token
      ? { programId: TOKEN_METADATA_PROGRAM_ADDRESS, data: "D9kCuD4PTuQuyCK", accounts: [card] }
      : standard === "compressed"
        ? {
            programId: BUBBLEGUM_PROGRAM_ADDRESS,
            data: compressedTransfer(i),
            accounts: [0, 0, 0, 0, 0, slots[i], tree],
          }
        : { programId: MPL_CORE_PROGRAM_ADDRESS, data: "24o", accounts: [card, 0, 0, 0, slots[i]] };
    locations.set(card, { owner, standard });
    const budget = { programId: "ComputeBudget111111111111111111111111111111" };
    const transaction = {
      slot: 1,
      meta: {
        err: null,
        preTokenBalances: [],
        postTokenBalances: token ? [{ mint: card, owner: slots[i], uiTokenAmount: { amount: "1" } }] : [],
      },
      transaction: {
        message: {
          accountKeys: [{ pubkey: parties.vaultSigner, signer: true }],
          instructions: [
            budget,
            transfer,
            {
              programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
              parsed: `${memo}:send:r${"a".repeat(64)}`,
            },
            budget,
          ],
        },
      },
    };
    deliveries.set(i, { card, transaction });
    return card;
  }
  function assign(bit = 0) {
    const a = snapshot.allocation ?? error("NotRequested");
    a.state = "assigned";
    a.bit = bit;
  }
  function record(i: I, card: Address, standard: CardStandard, next: "Held" | "Delivered" | "Released") {
    const location = locations.get(card);
    if (location?.owner !== slots[i] || location.standard !== standard) error("CardNotReadable");
    Object.assign(current().slots[i], { state: next, card, standard });
    if (next !== "Held")
      location.owner = next === "Released" ? parties.treasury : current().seats[seat(i)].player;
  }
  function assignedPaidSlot(i: I) {
    if (battle) battleOwner(i);
    else if (current().state !== "Requested") error("RoomNotRequested");
    else if (snapshot.allocation?.state !== "assigned") error("NotAssigned");
    const slot = current().slots[i];
    if (slot.state !== "Paid") error("SlotNotPaid");
    return slot;
  }
  function checkRecipient(i: I, standard: CardStandard) {
    if ((standard === "pnft" || standard === "legacy") && unusable.has(i)) error("RecipientAccountUnusable");
  }
  function resolvePaid(i: I, card: Address, standard: CardStandard, next: "Held" | "Delivered", owner?: I) {
    const slot = assignedPaidSlot(i);
    if (owner !== (battle ? battleOwner(i) : undefined)) error("WrongRecipient");
    if (current().values?.[i] && slot.card !== card) error("NotTheValuedCard");
    if (state.clock > slot.limit) error("PastLimit");
    if (next === "Delivered") checkRecipient(i, standard);
    release(prices[i], () => record(i, card, standard, next));
    cash.pool += prices[i];
  }
  let tail = Promise.resolve();
  const deps: RoomRunnerDeps = {
    now: () => state.clock,
    alert: (_, i, reason, card) => alerts.push([i, reason, card].join("/")),
    store: {
      async exclusive(_, run) {
        const previous = tail;
        let unlock = () => {};
        tail = new Promise<void>((resolve) => {
          unlock = resolve;
        });
        await previous;
        try {
          return await run();
        } finally {
          unlock();
        }
      },
      async read(r, i) {
        return structuredClone(records.get(keyOf(r, i)) ?? {});
      },
      async save(r, i, record) {
        if (state.crash === "halted") error("Crash");
        records.set(keyOf(r, i), structuredClone(record));
      },
    },
    vault: {
      async generatePack(slot, code) {
        const i = slots.indexOf(slot);
        if (code !== played.packs[i].code || orders.has(i)) error("UnexpectedPack");
        const memo = `cc-${i}`;
        const order = { memo, payMemo: `${memo}:open:${state.terms[i]}`, transaction: `tx${i}` };
        effect(`generate${i}`, () => orders.set(i, order));
        return order;
      },
      async generationStatus(slot) {
        return state.uncertain ? "unknown" : (orders.get(slots.indexOf(slot)) ?? "absent");
      },
      async openPack(memo) {
        const i = Number(memo.slice(3)) as I;
        if (battle) {
          if (current().state !== "Battle") error("UnexpectedOpen");
          const { to, standard } = pulls[i];
          if (to === "nowhere") error("PACK_NOT_COVERED");
          // One memo opens one Pack: asked again, the Vault gives the same answer.
          if (!opened.has(i))
            effect(`openPack${i}`, () => {
              opened.add(i);
              arrive(i, standard, to === "slot" ? slots[i] : elsewhere);
            });
          const { card } = deliveries.get(i) ?? error("NoCard");
          return {
            card,
            signature: `open${i}`,
            name: `Card ${i}`,
            cents: pulls[i].cents ?? Number(pulls[i].price / 10000n),
          };
        }
        if (snapshot.allocation?.state !== "assigned" || opened.has(i) || orders.get(i)?.memo !== memo)
          error("UnexpectedOpen");
        effect(`openPack${i}`, () => opened.add(i));
      },
      async cardQuote({ card, holder, memo }) {
        const i = Number(memo.slice(3)) as I;
        const { price, signed } = pulls[i];
        if (!signed) return;
        if (state.memoFormat !== "buyback") error("QuoteMemoMismatch");
        if (deliveries.get(i)?.card !== card || locations.get(card)?.owner !== holder) return;
        const quote = { card, holder, destination: key(60), price, expiresAt: 1, quoteId: "7" };
        return { ...quote, verification: signature(i, quote) };
      },
      async openingStatus(memo) {
        return state.uncertain ? "unknown" : opened.has(Number(memo.slice(3))) ? "opened" : "absent";
      },
    },
    chain: {
      async read(r) {
        if (r !== room) error("WrongAddress");
        return structuredClone(snapshot);
      },
      async delivery(slot) {
        const i = slots.indexOf(slot) as I;
        return battle && pulls[i].to !== "slot" ? undefined : deliveries.get(i);
      },
      async strayed(slot, _, { signature }) {
        const i = slots.indexOf(slot) as I;
        return signature === `open${i}` && opened.has(i) && pulls[i].to === "elsewhere";
      },
      async location(card) {
        return locations.get(card);
      },
      async openRoom() {
        return effect("openRoom", () => {
          if (
            records.size !== 2 ||
            snapshot.room ||
            [0, 1].some((i) => !records.get(keyOf(room, i as I))?.order)
          )
            error("UnexpectedRoom");
          if (battle && !isDeepStrictEqual(played.packs[0], played.packs[1])) error("NotTheSamePack");
          if (battle && entry !== prices[0]) error("WrongEntry");
          cash.players[0] -= entry;
          snapshot.vault += entry;
          const empty = () => ({
            state: "Unpaid" as const,
            memo: "",
            limit: 0n,
            card: key(0),
            standard: "core" as const,
          });
          snapshot.room = {
            state: "Open",
            ...(battle ? { mode: "battle" as const, values: [0n, 0n] as const } : {}),
            parties,
            seats: [offer.first, second],
            room: offer.roomId,
            packs: played.packs,
            entry,
            joinCutoff: state.clock + 1800n,
            orderCutoff: 0n,
            requestCutoff: 0n,
            reserveLeft: 0n,
            owed: [0n, 0n],
            slots: [empty(), empty()],
          };
        });
      },
      async expireRoom() {
        return effect("expireRoom", () => {
          current().state = "Closed";
          cash.players[0] += entry;
          snapshot.vault -= entry;
        });
      },
      async joinRoom() {
        return effect("joinRoom", () => {
          const r = current();
          r.state = "Locked";
          r.reserveLeft = reserve;
          r.orderCutoff = state.clock + 600n;
          r.requestCutoff = state.clock + 900n;
          cash.players[1] -= entry;
          cash.pool -= reserve;
          cash.reserved += reserve;
          snapshot.vault = reserve;
          snapshot.balances = [prices[0], prices[1]];
        });
      },
      async paySlot(_, i, order) {
        return effect(`pay${i}`, () => {
          const s = current().slots[i];
          if (s.state !== "Unpaid" || !isDeepStrictEqual(order, orders.get(i))) error("UnexpectedPayment");
          if (state.clock > current().orderCutoff) error("PastCutoff");
          const [first, last] = [current().slots[1 - i], s];
          const termsOf = (memo: string) => memo.slice(memo.indexOf(":"));
          if (battle && first.state === "Paid" && termsOf(first.memo) !== termsOf(order.payMemo))
            error("PackTermsDiffer");
          s.state = "Paid";
          s.memo = order.payMemo;
          s.limit = state.clock + 8100n;
          if (battle) {
            s.limit = 0n;
            if (first.state === "Paid") {
              current().state = "Battle";
              first.limit = last.limit = state.clock + 11700n;
            }
          }
          snapshot.balances[i] -= prices[i];
          cash.vault += prices[i];
        });
      },
      async requestRoomAssignment() {
        return effect("request", () => {
          if (battle) error("NotForABattle");
          if (current().slots.some((s) => s.state !== "Paid")) error("Unpaid");
          current().state = "Requested";
          snapshot.allocation = {
            state: "requested",
            bit: 0,
            terms: { room: offer.roomId, kind: 1, cutoff: state.clock + 300n },
          };
        });
      },
      async unwindRoom(_, withAllocation) {
        return effect("unwind", () => {
          if (withAllocation !== Boolean(snapshot.allocation) || snapshot.allocation?.state === "assigned")
            error("WrongAllocation");
          const { state: at, orderCutoff, requestCutoff, slots: all } = current();
          const { clock } = state;
          const cutoff = snapshot.allocation?.terms.cutoff;
          if (at !== (withAllocation ? "Requested" : "Locked")) error("RoomNotLocked");
          const late =
            clock > requestCutoff || (all.some((s) => s.state === "Unpaid") && clock > orderCutoff);
          if (cutoff === undefined ? !late : clock <= cutoff) error("CutoffNotReached");
          current().state = "Unwound";
          current().owed = [entry, entry];
          for (const i of [0, 1] as const)
            if (current().slots[i].state === "Unpaid") {
              snapshot.balances[i] -= prices[i];
              cash.pool += prices[i];
            }
        });
      },
      async recordValue(_, i, quote) {
        return effect(`value${i}`, () => {
          const { state: at, values, slots: all } = current();
          if (at !== "Battle" || !values) error("RoomNotInBattle");
          if (state.clock > all[i].limit - 3600n) error("PastValueCutoff");
          if (values[i]) error("ValueAlreadyWritten");
          if (quote.price <= 0n) error("NoValue");
          if (quote.verification !== signature(i, quote)) error("PriceNotSignedByVault");
          current().values = i === 0 ? [quote.price, values[1]] : [values[0], quote.price];
          all[i].card = quote.card;
        });
      },
      async compensate(_, i) {
        return effect(`compensate${i}`, () => {
          const slot = assignedPaidSlot(i);
          if (state.clock <= slot.limit) error("LimitNotReached");
          slot.state = "Compensated";
          const [a, b] = current().owed;
          current().owed = seat(i) === 0 ? [a + prices[i], b] : [a, b + prices[i]];
        });
      },
      async payOwed(_, i) {
        return effect(`owed${i}`, () => {
          const amount = current().owed[i];
          if (!amount) error("NothingOwed");
          release(amount, () => {
            cash.players[i] += amount;
          });
          current().owed = i === 0 ? [0n, current().owed[1]] : [current().owed[0], 0n];
        });
      },
      async deliver(_, i, { card, standard }, owner) {
        return effect(`deliver${i}`, () => resolvePaid(i, card, standard, "Delivered", owner));
      },
      async hold(_, i, { card, standard }, owner) {
        if (standard !== "pnft" && standard !== "legacy") error("NothingHoldsThisCard");
        return effect(`hold${i}`, () => resolvePaid(i, card, standard, "Held", owner));
      },
      async sendHeld(_, i, { card, standard }, recipient) {
        return effect(`send${i}`, () => {
          const slot = current().slots[i];
          if (recipient !== current().seats[seat(i)].player) error("WrongRecipient");
          if (slot.state !== "Held") error("SlotNotHeld");
          if (slot.card !== card || slot.standard !== standard) error("NotTheHeldCard");
          checkRecipient(i, standard);
          record(i, card, standard, "Delivered");
        });
      },
      async release(_, i, { card, standard }, server) {
        if (server !== current().parties.server) error("NotTheServer");
        const slot = current().slots[i];
        if (slot.state !== "GivenUp" && !(current().state === "Unwound" && slot.state === "Paid"))
          error("CardNotKasors");
        return effect(`release${i}`, () => {
          record(i, card, standard, "Released");
        });
      },
      async sweepSlot(_, i) {
        return effect(`sweep${i}`, () => {
          cash.pool += snapshot.balances[i];
          snapshot.balances[i] = 0n;
        });
      },
      async sweepRoom() {
        return effect("sweepRoom", () => {
          const keep = current().state === "Open" ? entry : current().reserveLeft;
          cash.pool += snapshot.vault - keep;
          snapshot.vault = keep;
        });
      },
    },
  };
  return {
    room,
    slots,
    deps,
    state,
    cash,
    snapshot,
    effects,
    alerts,
    refused,
    unusable,
    pulls,
    arrive,
    assign,
    locations,
    current,
    parties,
  };
}
