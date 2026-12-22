import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRoomAddress } from "@kasor/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  decompileTransactionMessage,
  generateKeyPairSigner,
  getAddressDecoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { getSetComputeUnitPriceInstruction } from "@solana-program/compute-budget";
import { afterEach, expect, it, vi } from "vitest";
import type { Reserve } from "@/lib/games/rooms";
import type { Pack } from "@/lib/packs";
import { createEntries, type EntryDeps } from "@/server/rooms/entries";
import { openMatching } from "@/server/rooms/matching";
import { openFundedRooms } from "@/server/rooms/records";
import type { RoomView } from "@/server/rooms/runner";
import home from "./fixtures/home/packs.json";

const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const code = "eionepiece_25";
const packs = home.packs.filter((p) => [code, "eionepiece_50", "eionepiece_100"].includes(p.code)) as Pack[];
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close();
});
const named = (name: string) => Object.assign(new Error(name), { name });

async function world() {
  const dir = mkdtempSync(join(tmpdir(), "entries-"));
  closing.push(() => rmSync(dir, { recursive: true, force: true }));
  const state = {
    clock: 1_800_000_000_000,
    backing: 750_000_000n as bigint | undefined,
    lose: false,
    signable: true,
    usdc: 100_000_000n,
    lands: true,
  };
  const now = () => state.clock;
  const records = openFundedRooms({ file: join(dir, "funded.sqlite"), network: "devnet", now });
  closing.push(records.close);
  let n = 0;
  const matching = openMatching({
    file: join(dir, "rooms.sqlite"),
    network: "devnet",
    now,
    randomBytes: (size) => Buffer.alloc(size, ++n),
    identity: async () => true,
    catalog: async () => packs,
    funded: (id) => records.started(id),
    battles: () => true,
  });
  closing.push(matching.close);
  const [ana, ben, server] = await Promise.all([1, 2, 3].map(() => generateKeyPairSigner()));
  const chain = new Map<string, RoomView>();
  const fresh = new Map<string, number>();
  const sent: string[] = [];
  const outcomes = new Map<string, "landed" | "dead">();
  const deps: EntryDeps = {
    network: "devnet",
    now,
    records,
    room: (id) => matching.read(id).room,
    hold: matching.hold,
    offer: matching.offer,
    take: matching.take,
    vacate: matching.vacate,
    holds: async () => state.usdc,
    lands: async () => state.lands,
    backing: async () => state.backing,
    view: async (game) => chain.get(game.room),
    async reserve({ roomId }) {
      const room = await findRoomAddress(roomId);
      const asked = fresh.get(room) ?? state.clock;
      if (state.clock - asked > 120_000) throw named("PackAnswerStale");
      fresh.set(room, asked);
      return BigInt(asked) / 1000n + 120n;
    },
    async build(game, kind, seat) {
      // The memo of this stand-in is its blockhash: one per room, kind and Seat.
      const life = getAddressDecoder().decode(
        Buffer.concat([Buffer.from(game.room.slice(0, 28)), Buffer.from(`${kind}${seat}`.slice(-4))]),
      );
      const tx = compileTransaction(
        pipe(
          createTransactionMessage({ version: 0 }),
          (m) => setTransactionMessageFeePayer(game.seats[seat].player as Address, m),
          (m) =>
            setTransactionMessageLifetimeUsingBlockhash(
              { blockhash: blockhash(life), lastValidBlockHeight: 10n },
              m,
            ),
        ),
      );
      return { transaction: new Uint8Array(getTransactionEncoder().encode(tx)), lastValid: 10 };
    },
    signable: async () => state.signable,
    async cosign(bytes) {
      const tx = getTransactionDecoder().decode(bytes);
      return {
        signature: getSignatureFromTransaction(tx as Parameters<typeof getSignatureFromTransaction>[0]),
        wire: getBase64EncodedWireTransaction(tx),
      };
    },
    async send(wire) {
      sent.push(wire);
      if (state.lose) throw new Error("Lost answer");
    },
    outcome: async (signature) => outcomes.get(signature) ?? "unknown",
  };
  const terms = (await matching.mine(code)).terms;
  if (!terms) throw new Error("No terms");
  const reserve = (who: KeyPairSigner, mint: string) =>
    matching.reserve({ wallet: who.address, mint, code, hash: terms.hash, kind: "public" });
  const id = (await reserve(ana, bonk)).room?.id ?? "";
  const leave = (who: KeyPairSigner, mint: string) =>
    matching.leave({
      id,
      wallet: who.address,
      mint,
      seat: matching.leaveBinding({ id, wallet: who.address, mint }) ?? "",
    });
  async function sign(who: KeyPairSigner, transaction: string) {
    const tx = getTransactionDecoder().decode(Buffer.from(transaction, "base64"));
    return getBase64EncodedWireTransaction(await partiallySignTransaction([who.keyPair], tx));
  }
  const entries = createEntries(deps);
  async function pay(who: KeyPairSigner) {
    const issued = await entries.issue(id, who.address);
    if ("error" in issued) throw named(issued.error);
    return entries.submit(id, who.address, await sign(who, issued.transaction));
  }
  function onChain(state: RoomView["state"]) {
    const game = records.game(id);
    if (!game) throw new Error("No game");
    chain.set(game.room, { state, joinCutoff: BigInt(now() / 1000 + 1800) } as RoomView);
  }
  return {
    show: (room: string, view: RoomView) => chain.set(room, view),
    deps,
    state,
    records,
    matching,
    entries,
    ana,
    ben,
    server,
    id,
    reserve,
    leave,
    sign,
    pay,
    onChain,
    sent,
    outcomes,
    fresh,
  };
}
async function seated() {
  const w = await world();
  await w.reserve(w.ben, wif);
  return w;
}

it("takes no Entry until both Seats are reserved, and none from a stranger", async () => {
  const w = await world();
  expect(await w.entries.issue(w.id, w.ana.address)).toEqual({ error: "NotReserved" });
  await w.reserve(w.ben, wif);
  expect(await w.entries.issue(w.id, w.server.address)).toEqual({ error: "NotYourRoom" });
  expect(await w.entries.issue(w.id, w.ben.address)).toEqual({ error: "WaitingForHost" });
  expect(await w.entries.issue("0".repeat(64), w.ana.address)).toEqual({ error: "RoomMissing" });
  expect(w.fresh.size).toBe(0);
});
it("takes 37.50 from each Player, the first Seat before the second", async () => {
  const w = await seated();
  expect(await w.entries.issue(w.id, w.ana.address)).toMatchObject({ kind: "open", entry: "37500000" });
  expect(await w.pay(w.ana)).toHaveProperty("signature");
  w.onChain("Open");
  expect(await w.entries.issue(w.id, w.ben.address)).toMatchObject({ kind: "join", entry: "37500000" });
  expect(await w.pay(w.ben)).toHaveProperty("signature");
  expect(w.sent).toHaveLength(2);
});
it("sends nothing the server did not write or the Player did not sign", async () => {
  const w = await seated();
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw named(issued.error);
  const forged = await w.sign(w.ben, issued.transaction).catch(() => issued.transaction);
  expect(await w.entries.submit(w.id, w.ana.address, issued.transaction)).toEqual({ error: "EntryChanged" });
  expect(await w.entries.submit(w.id, w.ana.address, forged)).toEqual({ error: "EntryChanged" });
  expect(await w.entries.submit(w.id, w.ana.address, "AAAA")).toEqual({ error: "EntryChanged" });
  expect(w.sent).toEqual([]);
});
/** What a phone wallet hands back: the transaction with an instruction of its own. */
function withAdded(transaction: string, added: Instruction) {
  const { messageBytes } = getTransactionDecoder().decode(Buffer.from(transaction, "base64"));
  const message = decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(messageBytes));
  return getBase64EncodedWireTransaction(
    compileTransaction(
      appendTransactionMessageInstruction(added, message) as Parameters<typeof compileTransaction>[0],
    ),
  );
}
it("takes an Entry whose wallet set its own network fee, once", async () => {
  const w = await seated();
  await w.pay(w.ana);
  w.onChain("Open");
  const issued = await w.entries.issue(w.id, w.ben.address);
  if ("error" in issued) throw named(issued.error);
  const fee = getSetComputeUnitPriceInstruction({ microLamports: 50_000n });
  const signed = await w.sign(w.ben, withAdded(issued.transaction, fee));
  const paid = await w.entries.submit(w.id, w.ben.address, signed);
  expect(paid).toHaveProperty("signature");
  expect(w.sent.at(-1)).toBe(signed);
  expect(await w.entries.submit(w.id, w.ben.address, await w.sign(w.ben, issued.transaction))).toEqual(paid);
  expect(w.sent).toHaveLength(2);
});
it("sends one payment when two signed forms of one Entry arrive together", async () => {
  const w = await seated();
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw named(issued.error);
  const fee = getSetComputeUnitPriceInstruction({ microLamports: 50_000n });
  const forms = [issued.transaction, withAdded(issued.transaction, fee)];
  const signed = await Promise.all(forms.map((form) => w.sign(w.ana, form)));
  const [a, b] = await Promise.all(signed.map((form) => w.entries.submit(w.id, w.ana.address, form)));
  expect(a).toHaveProperty("signature");
  expect(b).toEqual(a);
  expect(w.sent).toHaveLength(1);
});
it("logs an Entry that came back without the Player's signature", async () => {
  const w = await seated();
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  closing.push(() => log.mockRestore());
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw named(issued.error);
  expect(await w.entries.submit(w.id, w.ana.address, issued.transaction)).toEqual({ error: "EntryChanged" });
  expect(log.mock.calls.flat().join(" ")).toContain("not signed by the Player");
});
it("refuses an Entry with any other instruction added, and logs why", async () => {
  const w = await seated();
  const memo = {
    programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    data: new TextEncoder().encode("extra"),
  };
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  closing.push(() => log.mockRestore());
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw named(issued.error);
  const signed = await w.sign(w.ana, withAdded(issued.transaction, memo));
  expect(await w.entries.submit(w.id, w.ana.address, signed)).toEqual({ error: "EntryChanged" });
  expect(w.sent).toEqual([]);
  expect(log.mock.calls.flat().join(" ")).toContain("an added instruction is not a wallet guard's");
});
it("keeps a signed Entry whose answer was lost, and never takes a second one while it may still land", async () => {
  const w = await seated();
  w.state.lose = true;
  const paid = await w.pay(w.ana);
  if ("error" in paid) throw named(paid.error);
  expect(await w.entries.issue(w.id, w.ana.address)).toEqual({ error: "EntrySent" });
  w.outcomes.set(paid.signature, "dead");
  w.state.lose = false;
  w.state.clock += 10_000;
  expect(await w.entries.issue(w.id, w.ana.address)).toMatchObject({ kind: "open" });
});
it("keeps the transaction a Player is signing when someone else asks for it", async () => {
  const w = await seated();
  const first = await w.entries.issue(w.id, w.ana.address);
  expect(await w.entries.issue(w.id, w.ana.address)).toEqual(first);
  if ("error" in first) throw named(first.error);
  expect(await w.entries.submit(w.id, w.ana.address, await w.sign(w.ana, first.transaction))).toHaveProperty(
    "signature",
  );
});
it("answers a repeated submission with the same payment", async () => {
  const w = await seated();
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw named(issued.error);
  const signed = await w.sign(w.ana, issued.transaction);
  const [a, b] = await Promise.all([
    w.entries.submit(w.id, w.ana.address, signed),
    w.entries.submit(w.id, w.ana.address, signed),
  ]);
  const answers = [a, b, await w.entries.submit(w.id, w.ana.address, signed)];
  expect(new Set(answers.map((x) => ("signature" in x ? x.signature : x.error))).size).toBe(1);
  expect(w.sent).toHaveLength(1);
});
it("asks the Vault for no Pack until the Player has signed", async () => {
  const w = await seated();
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw named(issued.error);
  await w.entries.submit(w.id, w.ana.address, issued.transaction);
  expect(w.fresh.size).toBe(0);
  // However long the Player reads the page before signing, the Packs' two minutes have not begun.
  w.state.clock += 121_000;
  expect(await w.entries.submit(w.id, w.ana.address, await w.sign(w.ana, issued.transaction))).toHaveProperty(
    "signature",
  );
  expect(w.fresh.size).toBe(1);
});
it("starts again under a new id when the Packs asked for have gone stale, and charges nothing", async () => {
  const w = await seated();
  w.records.keepShares(w.id, [8500, 9000]);
  const { cosign } = w.deps;
  w.deps.cosign = async () => {
    throw named("Offline");
  };
  await expect(w.pay(w.ana)).rejects.toThrow("Offline");
  w.deps.cosign = cosign;
  w.records.keepShares(w.id, [8500, 9000]);
  const first = w.records.game(w.id)?.room;
  w.state.clock += 121_000;
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw named(issued.error);
  const signed = await w.sign(w.ana, issued.transaction);
  expect(await w.entries.submit(w.id, w.ana.address, signed)).toEqual({ error: "EntryTooLate" });
  expect(w.sent).toEqual([]);
  // The new Packs are checked at the share they are reserved at, not the old one.
  expect(w.records.shares(w.id)).toBeUndefined();
  expect(await w.pay(w.ana)).toHaveProperty("signature");
  expect(w.records.game(w.id)?.room).not.toBe(first);
  expect(await w.entries.submit(w.id, w.ana.address, signed)).toEqual({ error: "EntryChanged" });
  expect(w.sent).toHaveLength(1);
});
it("keeps a paid room as its Players' own until it is over, however long that takes", async () => {
  const w = await seated();
  await w.pay(w.ana);
  w.state.clock += 3 * 3_600_000;
  expect((await w.matching.mine(code, w.ana.address)).room).toMatchObject({ id: w.id, state: "reserved" });
  expect(w.matching.read(w.id).room?.state).toBe("reserved");
});
it("refuses both Entries the pool cannot back, before either Player signs", async () => {
  const w = await seated();
  w.state.backing = 74_999_999n;
  expect(await w.entries.issue(w.id, w.ana.address)).toEqual({ error: "PoolCannotBackRoom" });
  w.state.backing = undefined;
  expect(await w.entries.issue(w.id, w.ana.address)).toEqual({ error: "EntriesClosed" });
  w.state.backing = 75_000_000n;
  await w.pay(w.ana);
  w.onChain("Open");
  w.state.backing = 0n;
  expect(await w.entries.issue(w.id, w.ben.address)).toEqual({ error: "PoolCannotBackRoom" });
});
it("lets a Seat be left until an Entry is sent, and holds both Seats after it", async () => {
  const w = await seated();
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw named(issued.error);
  const signed = await w.sign(w.ana, issued.transaction);
  expect(w.leave(w.ben, wif).error).toBeUndefined();
  expect(await w.entries.submit(w.id, w.ana.address, signed)).toEqual({ error: "SeatChanged" });
  expect(w.sent).toEqual([]);
  await w.reserve(w.ben, bonk);
  expect(await w.pay(w.ana)).toHaveProperty("signature");
  expect(w.records.game(w.id)?.seats[1]).toEqual({ player: w.ben.address, mint: bonk });
  expect(w.leave(w.ben, bonk)).toEqual({ error: "RoomFunded" });
  expect(w.leave(w.ana, bonk)).toEqual({ error: "RoomFunded" });
  w.state.clock += 20 * 60_000;
  expect(w.matching.read(w.id).room?.state).toBe("reserved");
});
it("gives the first Player their Entry back on request while they wait alone", async () => {
  const w = await seated();
  expect(await w.entries.issue(w.id, w.ana.address, true)).toEqual({ error: "EntryClosed" });
  await w.pay(w.ana);
  w.onChain("Open");
  expect(await w.entries.issue(w.id, w.ben.address, true)).toEqual({ error: "EntryClosed" });
  const issued = await w.entries.issue(w.id, w.ana.address, true);
  expect(issued).toMatchObject({ kind: "leave" });
  if ("error" in issued) throw named(issued.error);
  expect(await w.entries.submit(w.id, w.ana.address, await w.sign(w.ana, issued.transaction))).toHaveProperty(
    "signature",
  );
  w.onChain("Locked");
  expect(await w.entries.issue(w.id, w.ana.address, true)).toEqual({ error: "EntryClosed" });
  expect(await w.entries.issue(w.id, w.ben.address)).toEqual({ error: "EntryClosed" });
});
it("takes no Entry for a room whose other Seat was left while it was being signed", async () => {
  const w = await seated();
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw new Error(issued.error);
  const signed = await w.sign(w.ana, issued.transaction);
  const { cosign } = w.deps;
  w.deps.cosign = async (bytes) => {
    const final = await cosign(bytes);
    await w.leave(w.ben, wif);
    return final;
  };
  expect(await w.entries.submit(w.id, w.ana.address, signed)).toEqual({ error: "SeatChanged" });
  expect(w.sent).toEqual([]);
  expect(w.records.started(w.id)).toBe(false);
});
it("never saves an Entry for an attempt that was replaced", async () => {
  const w = await seated();
  await w.entries.issue(w.id, w.ana.address);
  const old = w.records.game(w.id);
  if (!old) throw new Error("No game");
  await w.records.begin(w.id, old);
  expect(w.records.sign(old.room, 0, "open", { signature: "late", wire: "late" })).toBe(false);
});
it("saves the Entry before it holds the Seats, so another process cannot free one in between", async () => {
  const w = await seated();
  const issued = await w.entries.issue(w.id, w.ana.address);
  if ("error" in issued) throw new Error(issued.error);
  const { hold } = w.deps;
  w.deps.hold = (...args) => {
    expect(w.leave(w.ben, wif)).toEqual({ error: "RoomFunded" });
    return hold(...args);
  };
  expect(await w.entries.submit(w.id, w.ana.address, await w.sign(w.ana, issued.transaction))).toHaveProperty(
    "signature",
  );
});
it("lets one wallet pay into rooms of two different Pack pairs, each with its own Packs and refund", async () => {
  const w = await seated();
  const next = "eionepiece_50";
  const { terms } = await w.matching.mine(next);
  if (!terms) throw new Error("No terms");
  expect(terms.packs.map((p) => p.code)).toEqual(["eionepiece_50", "eionepiece_100"]);
  const sit = (who: KeyPairSigner, mint: string) =>
    w.matching.reserve({ wallet: who.address, mint, code: next, hash: terms.hash, kind: "public" });
  const other = (await sit(w.ana, bonk)).room?.id ?? "";
  expect((await sit(w.ben, wif)).room?.id).toBe(other);
  expect(await w.pay(w.ana)).toHaveProperty("signature");
  const issued = await w.entries.issue(other, w.ana.address);
  if ("error" in issued) throw new Error(issued.error);
  expect(issued.entry).toBe("75000000");
  expect(
    await w.entries.submit(other, w.ana.address, await w.sign(w.ana, issued.transaction)),
  ).toHaveProperty("signature");
  const games = w.records.unsettled();
  expect(games.map((g) => g.id).sort()).toEqual([w.id, other].sort());
  expect(new Set(games.map((g) => g.room)).size).toBe(2);
  expect(w.sent).toHaveLength(2);
});

/** One press each: the payment itself takes the Seat. */
async function open() {
  const w = await world();
  // The Seat Ana holds without paying is from before this flow, not a payment going through now.
  w.state.clock += 180_000;
  const cat = await generateKeyPairSigner();
  const { terms } = await w.matching.mine(code);
  if (!terms) throw new Error("No terms");
  type Ask = { kind: "public" | "private" } | { kind: "invite"; id: string; secret: string };
  const ask = (mint: string, how: Ask) => ({ mint, code, hash: terms.hash, ...how }) as Reserve;
  async function start(who: KeyPairSigner, mint: string, how: Ask) {
    const issued = await w.entries.start(who.address, ask(mint, how));
    if ("error" in issued) throw named(issued.error);
    const signed = await w.sign(who, issued.transaction);
    return {
      ...issued,
      signed,
      press: (sale?: string) => w.entries.finish(who.address, issued.draft, signed, sale),
    };
  }
  function onChain(id: string, state: RoomView["state"] = "Open") {
    const game = w.records.game(id);
    if (!game) throw new Error("No game");
    w.show(game.room, { state, joinCutoff: BigInt(w.state.clock / 1000 + 1800) } as RoomView);
  }
  /** Ana's private room, paid and on chain. */
  async function hosted() {
    const host = await start(w.ana, bonk, { kind: "private" });
    expect(await host.press()).toMatchObject({ id: host.id });
    onChain(host.id);
    return { id: host.id, secret: host.secret ?? "" };
  }
  return { ...w, cat, ask, start, onChain, hosted };
}
it("takes a Seat with one signed payment each: Ana opens and pays, Ben joins and pays", async () => {
  const w = await open();
  const ana = await w.start(w.ana, bonk, { kind: "private" });
  expect(ana).toMatchObject({
    kind: "open",
    entry: "37500000",
    secret: expect.stringMatching(/^[0-9a-f]{32}$/),
  });
  // Asking keeps nothing: no Seat, no room, and no Pack asked of the Vault.
  expect(w.matching.read(ana.id)).toEqual({ error: "RoomMissing" });
  expect(w.fresh.size).toBe(0);
  expect(await ana.press()).toEqual({ id: ana.id, signature: expect.any(String) });
  expect(w.matching.read(ana.id).room).toMatchObject({
    state: "waiting",
    kind: "private",
    seats: [{ player: w.ana.address, mint: bonk }],
  });
  w.onChain(ana.id);
  const ben = await w.start(w.ben, bonk, { kind: "invite", id: ana.id, secret: ana.secret ?? "" });
  expect(ben).toMatchObject({ kind: "join", id: ana.id });
  expect(ben.secret).toBeUndefined();
  expect(await ben.press()).toHaveProperty("signature");
  expect(w.matching.read(ana.id).room?.state).toBe("reserved");
  expect(w.records.game(ana.id)?.seats.map((s) => s.player)).toEqual([w.ana.address, w.ben.address]);
  expect(w.sent).toHaveLength(2);
});
it("keeps the hash each Player's browser sent with the payment that took the Seat, and no later one", async () => {
  const w = await open();
  const ana = await w.start(w.ana, bonk, { kind: "private" });
  await ana.press("a".repeat(64));
  await ana.press("c".repeat(64));
  w.onChain(ana.id);
  const ben = await w.start(w.ben, bonk, { kind: "invite", id: ana.id, secret: ana.secret ?? "" });
  await ben.press("b".repeat(64));
  expect(w.records.game(ana.id)?.seats.map((s) => s.sale)).toEqual(["a".repeat(64), "b".repeat(64)]);
  expect(JSON.stringify(w.matching.read(ana.id))).not.toContain("a".repeat(64));
});
it("lets exactly one of two Players paying at once take the last Seat, and does not send the other's payment", async () => {
  const w = await open();
  const { id, secret } = await w.hosted();
  const link = { kind: "invite", id, secret } as const;
  const both = [await w.start(w.ben, bonk, link), await w.start(w.cat, bonk, link)];
  const answers = await Promise.all(both.map((one) => one.press()));
  const paid = answers.findIndex((a) => "signature" in a);
  expect(answers[1 - paid]).toMatchObject({ error: "RoomFull" });
  expect(w.sent).toHaveLength(2);
  const winner = [w.ben, w.cat][paid];
  expect(w.matching.read(id).room?.seats.map((s) => s.player)).toEqual([w.ana.address, winner.address]);
});
it("checks the invitation before it writes a payment, and keeps a private room out of the public queue", async () => {
  const w = await open();
  const { id } = await w.hosted();
  const wrong = w.ask(bonk, { kind: "invite", id, secret: "0".repeat(32) });
  expect(await w.entries.start(w.ben.address, wrong)).toEqual({ error: "BadInvite" });
  const stranger = await w.start(w.ben, wif, { kind: "public" });
  expect(stranger.kind).toBe("open");
  expect(stranger.id).not.toBe(id);
});
it("refuses a draft for another wallet, a changed draft and one from before a restart", async () => {
  const w = await open();
  const ana = await w.start(w.ana, bonk, { kind: "public" });
  expect(await w.entries.finish(w.ben.address, ana.draft, ana.signed)).toEqual({ error: "EntryChanged" });
  const [body, mac] = ana.draft.split(".");
  const other = JSON.parse(Buffer.from(body, "base64url").toString());
  const forged = Buffer.from(JSON.stringify({ ...other, id: "f".repeat(64) })).toString("base64url");
  for (const draft of [`${forged}.${mac}`, body, ""])
    expect(await w.entries.finish(w.ana.address, draft, ana.signed)).toEqual({ error: "EntryTooLate" });
  const restarted = createEntries(w.deps);
  expect(await restarted.finish(w.ana.address, ana.draft, ana.signed)).toEqual({ error: "EntryTooLate" });
  expect(await w.entries.finish(w.ana.address, ana.draft, ana.transaction)).toEqual({
    error: "EntryChanged",
  });
  expect(w.sent).toEqual([]);
});
it("joins the oldest room somebody paid into, and never one nobody paid for", async () => {
  const w = await open(); // world() left Ana an unpaid public Seat
  const first = await w.start(w.ben, wif, { kind: "public" });
  expect(first.kind).toBe("open");
  await first.press();
  w.onChain(first.id);
  w.state.clock += 1000;
  const second = await w.start(w.cat, bonk, { kind: "public" });
  expect(second).toMatchObject({ kind: "join", id: first.id });
  // Ana's own unpaid Seat does not stop her paying for another.
  const ana = await w.start(w.ana, bonk, { kind: "public" });
  expect(await second.press()).toHaveProperty("signature");
  expect(await ana.press()).toEqual({ error: "RoomFull" });
  const fresh = await w.start(w.ana, bonk, { kind: "public" });
  expect(fresh.kind).toBe("open");
  expect(await fresh.press()).toHaveProperty("signature");
  expect(w.sent).toHaveLength(3);
});
it("sends a second Player who also meant to open a room to the one just paid for", async () => {
  const w = await open();
  const [ben, cat] = [
    await w.start(w.ben, wif, { kind: "public" }),
    await w.start(w.cat, bonk, { kind: "public" }),
  ];
  await ben.press();
  expect(await cat.press()).toMatchObject({ error: "RoomChanged" });
  w.onChain(ben.id);
  expect(await w.start(w.cat, bonk, { kind: "public" })).toMatchObject({ kind: "join", id: ben.id });
  expect(w.sent).toHaveLength(1);
});
it("answers a repeated press with the same payment, and refuses a second room for the same Packs", async () => {
  const w = await open();
  const ana = await w.start(w.ana, bonk, { kind: "private" });
  const [a, b] = await Promise.all([ana.press(), ana.press()]);
  expect(b).toEqual(a);
  expect(w.sent).toHaveLength(1);
  expect(await w.entries.start(w.ana.address, w.ask(bonk, { kind: "public" }))).toEqual({
    error: "AlreadyReserved",
  });
});
it.each(["reserve", "cosign"] as const)("frees the Seat and charges nothing when %s fails", async (step) => {
  const w = await open();
  const real = w.deps[step];
  w.deps[step] = async () => {
    throw named("PackAnswerStale");
  };
  const ana = await w.start(w.ana, bonk, { kind: "private" });
  expect(await ana.press()).toEqual({ error: "EntryTooLate" });
  Object.assign(w.deps, { [step]: real });
  expect(w.sent).toEqual([]);
  expect(w.matching.read(ana.id).room).toMatchObject({ state: "cancelled", seats: [] });
  expect(await ana.press()).toMatchObject({ error: "RoomChanged" });
  const { id, secret } = await w.hosted();
  w.deps.cosign = async () => {
    throw named("Offline");
  };
  const link = { kind: "invite", id, secret } as const;
  const ben = await w.start(w.ben, bonk, link);
  await expect(ben.press()).rejects.toThrow("Offline");
  if (step === "cosign") w.deps.cosign = real as typeof w.deps.cosign;
  expect(w.matching.read(id).room).toMatchObject({ state: "waiting", seats: [{ player: w.ana.address }] });
  expect(w.records.game(id)?.seats).toHaveLength(1);
});
it("keeps a paid room for its Player after the wait, but takes nobody else in", async () => {
  const w = await open();
  const { id, secret } = await w.hosted();
  w.state.clock += 29.5 * 60_000;
  const late = w.ask(bonk, { kind: "invite", id, secret });
  expect(await w.entries.start(w.ben.address, late)).toEqual({ error: "Expired" });
  w.state.clock += 60 * 60_000;
  await w.start(w.cat, bonk, { kind: "public" });
  expect((await w.matching.mine(code, w.ana.address)).room).toMatchObject({ id, state: "waiting" });
  w.matching.release(id);
  expect(w.matching.read(id).room?.state).toBe("expired");
});
it("takes no second Entry before the first is on chain, once it is taken back, or at an unbacked price", async () => {
  const w = await open();
  const host = await w.start(w.ana, bonk, { kind: "private" });
  await host.press();
  const link = w.ask(bonk, { kind: "invite", id: host.id, secret: host.secret ?? "" });
  expect(await w.entries.start(w.ben.address, link)).toEqual({ error: "WaitingForHost" });
  w.onChain(host.id);
  w.state.backing = 74_999_999n;
  expect(await w.entries.start(w.ben.address, link)).toEqual({ error: "PoolCannotBackRoom" });
  w.state.backing = 75_000_000n;
  const ben = await w.start(w.ben, bonk, { kind: "invite", id: host.id, secret: host.secret ?? "" });
  const back = await w.entries.issue(host.id, w.ana.address, true);
  if ("error" in back) throw named(back.error);
  await w.entries.submit(host.id, w.ana.address, await w.sign(w.ana, back.transaction));
  expect(await ben.press()).toEqual({ error: "SeatChanged" });
  expect(w.sent).toHaveLength(2);
});
/** Everything the first payment waits for, before and after it is done, and who pays when a second one arrives there. */
const waits = (["lands", "take", "reserve", "cosign", "send"] as const).flatMap((step) =>
  (["before", "after"] as const).map((side) => ({ step, side })),
);
it.each(
  waits.flatMap((wait) => [
    { ...wait, seconds: 0 },
    { ...wait, seconds: 121 },
  ]),
)(
  "charges a Player once when a second payment arrives $side the first one's $step, $seconds s in",
  async (at) => {
    const { step, side, seconds } = at;
    const w = await open();
    const first = await w.start(w.ana, bonk, { kind: "private" });
    const second = await w.start(w.ana, bonk, { kind: "private" });
    const run = w.deps[step] as (...args: unknown[]) => Promise<unknown>;
    let other: Awaited<ReturnType<typeof second.press>> | undefined;
    const arrive = async () => {
      Object.assign(w.deps, { [step]: run });
      w.state.clock += seconds * 1000;
      other = await second.press();
    };
    Object.assign(w.deps, {
      [step]: async (...args: unknown[]) => {
        if (side === "before") await arrive();
        const answer = await run(...args);
        if (side === "after") await arrive();
        return answer;
      },
    });
    const one = await first.press();
    const seated = step !== "lands" && !(step === "take" && side === "before");
    const saved = step === "send";
    const refusal = !seated || saved ? "AlreadyReserved" : seconds ? "SeatChanged" : "Paying";
    const secondPays = !seated || (!saved && seconds > 0);
    expect(secondPays ? one : other).toEqual({ error: refusal });
    expect(secondPays ? other : one).toHaveProperty("signature");
    expect(w.sent).toHaveLength(1);
    const paid = secondPays ? second : first;
    expect((await w.matching.mine(code, w.ana.address)).room?.id).toBe(paid.id);
  },
);
it("sends nothing when the Seat went to someone else while the Vault was asked", async () => {
  const w = await open();
  const ana = await w.start(w.ana, bonk, { kind: "public" });
  const { reserve } = w.deps;
  w.deps.reserve = async (offer) => {
    // Ben comes in as an old page would, without paying, and Ana's Seat is emptied.
    await w.reserve(w.ben, wif);
    w.matching.vacate(ana.id, w.ana.address);
    return reserve(offer);
  };
  expect(await ana.press()).toEqual({ error: "SeatChanged" });
  expect(w.sent).toEqual([]);
  expect(w.records.started(ana.id)).toBe(false);
});
it("keeps nothing for a wallet without the USDC, or a payment the network would refuse", async () => {
  const w = await open();
  w.state.usdc = 37_499_999n;
  expect(await w.entries.start(w.ana.address, w.ask(bonk, { kind: "public" }))).toEqual({
    error: "NotEnoughUsdc",
  });
  w.state.usdc = 37_500_000n;
  const ana = await w.start(w.ana, bonk, { kind: "public" });
  w.state.lands = false;
  expect(await ana.press()).toEqual({ error: "WouldFail" });
  expect(w.matching.read(ana.id)).toEqual({ error: "RoomMissing" });
  expect(w.fresh.size).toBe(0);
  expect(w.sent).toEqual([]);
});
it("sends a second Player to wait a moment when a public room is being paid for", async () => {
  const w = await open();
  const [ben, cat] = [
    await w.start(w.ben, wif, { kind: "public" }),
    await w.start(w.cat, bonk, { kind: "public" }),
  ];
  const { reserve } = w.deps;
  w.deps.reserve = async (offer) => {
    w.deps.reserve = reserve;
    expect(await cat.press()).toMatchObject({ error: "HostPaying" });
    return reserve(offer);
  };
  expect(await ben.press()).toHaveProperty("signature");
  expect(w.sent).toHaveLength(1);
});
it("takes a Battle's Seats with the same single press, for the Pack's own price, and tells the runner it is one", async () => {
  const w = await open();
  const reserve = vi.spyOn(w.deps, "reserve");
  const { terms } = await w.matching.mine(code, undefined, "battle");
  const battle = { mode: "battle", hash: terms?.hash ?? "" } as const;
  const ana = await w.start(w.ana, bonk, { kind: "private", ...battle });
  expect(ana.entry).toBe("25000000");
  expect(await ana.press()).toHaveProperty("signature");
  expect(reserve.mock.lastCall?.[0]).toMatchObject({
    mode: "battle",
    entry: 25_000_000n,
    packs: [
      { code, price: 25_000_000n },
      { code, price: 25_000_000n },
    ],
  });
  w.onChain(ana.id);
  const ben = await w.start(w.ben, bonk, { kind: "invite", id: ana.id, secret: ana.secret ?? "", ...battle });
  expect(await ben.press()).toHaveProperty("signature");
  expect(w.records.game(ana.id)?.terms.mode).toBe("battle");
  expect(w.sent).toHaveLength(2);
});
it("charges nothing for a Battle whose two Packs came on different terms", async () => {
  const w = await open();
  w.deps.reserve = async () => {
    throw named("PackTermsDiffer");
  };
  const { terms } = await w.matching.mine(code, undefined, "battle");
  const ask = { kind: "private", mode: "battle", hash: terms?.hash ?? "" } as const;
  const ana = await w.start(w.ana, bonk, ask);
  expect(await ana.press()).toEqual({ error: "WouldFail" });
  expect(w.sent).toEqual([]);
  expect(w.matching.read(ana.id).room).toMatchObject({ state: "cancelled", seats: [] });
});
