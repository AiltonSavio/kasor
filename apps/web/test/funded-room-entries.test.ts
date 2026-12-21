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
