import { existsSync } from "node:fs";
import { decodeRoom, type FundedRoom, getDeliverCoreInstruction, type SlotIndex } from "@kasor/sdk";
import { type Address, address, getAddressEncoder, type Instruction, type KeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { finishable, finishBattle, readBattle, roomIdsOf } from "@/lib/games/finishBattle";
import { type CardQuote, priceInstructions } from "@/lib/games/roomCards";
import type { RoomRpc } from "@/lib/games/roomRpc";
import { send, tokenBalance, USDC } from "../../../packages/sdk/test/litesvm";
import { paidBattle, roomsBinary } from "../../../packages/sdk/test/roomVm";

const built = existsSync(roomsBinary);
type Vm = Awaited<ReturnType<typeof paidBattle>>;
const names = ["opening", "values", "cards"];

/** Ana's or Ben's browser: it reads the chain, asks for prices and sends what its own wallet signs. */
async function browser(vm: Vm, wallet: KeyPairSigner, worth: [bigint?, bigint?] = [31n * USDC, 22n * USDC]) {
  const log: string[] = [];
  const asked: SlotIndex[] = [];
  let clock = vm.read().slots[0].limit - 11_700n + 200n;
  const rpc: RoomRpc = async (method, params) => {
    if (method !== "getAccountInfo") throw new Error(method);
    const found = vm.svm.getAccount((params as [Address])[0]);
    const data = found.exists ? [Buffer.from(found.data).toString("base64"), "base64"] : undefined;
    return { value: found.exists ? { owner: found.programAddress, data } : null };
  };
  const price = async (_: Address, index: SlotIndex): Promise<CardQuote | undefined> => {
    asked.push(index);
    const value = worth[index];
    if (value === undefined) return;
    const { destinationOwner, expiresAt, quoteId, ed25519Instruction } = await vm.quote(index, value);
    return {
      card: vm.cards[index].card,
      holder: vm.slots[index],
      destination: address(destinationOwner),
      price: value,
      expiresAt,
      quoteId,
      verification: ed25519Instruction.data,
    };
  };
  const deps = {
    player: wallet.address,
    rpc,
    price,
    read: async (): Promise<FundedRoom | undefined> => vm.read(),
    submit: async (instructions: Instruction[]): Promise<unknown> => {
      log.push("signed");
      // As in the app, the wallet is handed plain accounts and signs as the fee payer.
      const plain = instructions.map((ix) => ({
        ...ix,
        accounts: ix.accounts?.map(({ address, role }) => ({ address, role })),
      }));
      return send(vm.svm, wallet, plain as Instruction[]);
    },
    now: () => clock,
    pause: async (ms: number) => {
      clock += BigInt(Math.ceil(ms / 1000));
    },
    step: (step: string) => log.push(step),
  };
  /** Kasor's server bringing a price or a Card in the middle of it. */
  const server = {
    value: async (index: SlotIndex) => {
      const quote = await price(vm.common.room, index);
      if (!quote) throw new Error("no price");
      await send(vm.svm, vm.server, priceInstructions({ room: vm.common.room, index, at: 0 }, quote));
    },
    card: (index: SlotIndex, winner: Address) =>
      vm.run(
        getDeliverCoreInstruction({
          ...vm.common,
          caller: vm.server,
          slot: vm.slots[index],
          index,
          ...vm.cards[index],
          recipient: winner,
        }),
      ),
  };
  return { deps, log, asked, server, at: (secs: bigint) => (clock = secs), clock: () => clock };
}
const holderOf = (vm: Vm, index: SlotIndex) => Buffer.from(vm.account(vm.cards[index].card)).subarray(1, 33);
const bytes = (key: Address) => Buffer.from(getAddressEncoder().encode(key));

describe.skipIf(!built)("a Player finishes a paid Battle against the rooms program", () => {
  it.each(["ana", "ben"] as const)(
    "%s ends it alone: both values, then both Cards to the winner",
    async (who) => {
      const vm = await paidBattle();
      const { deps, log } = await browser(vm, vm[who]);
      expect(await finishBattle(deps)).toMatchObject({ winner: 0, missing: [] });
      expect(vm.read().values).toEqual([31n * USDC, 22n * USDC]);
      for (const index of [0, 1] as const) expect(holderOf(vm, index)).toEqual(bytes(vm.ana.address));
      expect(tokenBalance(vm.svm, vm.common.poolUsdc)).toBe(300n * USDC);
      // One approval for both values and one for both Cards.
      expect(log).toEqual([names[0], names[1], "signed", names[2], "signed"]);
    },
  );
  it("says the network was not read, not what the network answered", async () => {
    const vm = await paidBattle();
    const { deps } = await browser(vm, vm.ana);
    deps.rpc = () => Promise.reject(new Error("RPC getAccountInfo returned 429"));
    await expect(finishBattle(deps)).rejects.toMatchObject({ reason: "no-room" });
    expect(vm.read().values).toEqual([31n * USDC, 22n * USDC]);
  });
  it("gives each Player their own Card on an exact tie", async () => {
    const vm = await paidBattle();
    const { deps } = await browser(vm, vm.ben, [25n * USDC, 25n * USDC]);
    expect(await finishBattle(deps)).toMatchObject({ winner: "tie", missing: [] });
    expect(holderOf(vm, 0)).toEqual(bytes(vm.ana.address));
    expect(holderOf(vm, 1)).toEqual(bytes(vm.ben.address));
  });
  it("keeps the values Kasor's server wrote while the wallet was open, and sends no Card twice", async () => {
    const vm = await paidBattle();
    const { deps, server } = await browser(vm, vm.ben);
    let sent = 0;
    const submit = deps.submit;
    deps.submit = async (instructions) => {
      sent++;
      if (sent === 1) {
        await server.value(0);
        await server.value(1);
      }
      if (sent === 2) await server.card(0, vm.ana.address);
      return submit(instructions);
    };
    // The second price asked for the same Card is another one: the first written has to stay.
    expect(await finishBattle(deps)).toMatchObject({ winner: 0, missing: [] });
    expect(vm.read().values).toEqual([31n * USDC, 22n * USDC]);
    expect(vm.read().slots.map((s) => s.state)).toEqual(["Delivered", "Delivered"]);
    expect(vm.read().owed).toEqual([0n, 0n]);
    expect(tokenBalance(vm.svm, vm.common.poolUsdc)).toBe(300n * USDC);
  });
  it("asks for nothing to be signed when the server has already finished", async () => {
    const vm = await paidBattle();
    const { deps, server, log } = await browser(vm, vm.ana);
    await server.value(0);
    await server.value(1);
    await server.card(0, vm.ana.address);
    await server.card(1, vm.ana.address);
    expect(await finishBattle(deps)).toMatchObject({ winner: 0, missing: [] });
    expect(log).toEqual([]);
  });
  it("brings the one value there is, then says the other Pack is not open", async () => {
    const vm = await paidBattle();
    const { deps, log } = await browser(vm, vm.ana, [31n * USDC, undefined]);
    await expect(finishBattle(deps)).rejects.toMatchObject({ reason: "not-open" });
    expect(vm.read().values).toEqual([31n * USDC, 0n]);
    expect(log.filter((l) => l === "signed")).toHaveLength(1);
  });
  it("sends nothing once the time for values is over", async () => {
    const vm = await paidBattle();
    const { deps, at, log, asked } = await browser(vm, vm.ana);
    at(vm.read().slots[0].limit - 3_600n + 1n);
    await expect(finishBattle(deps)).rejects.toMatchObject({ reason: "too-late" });
    expect([log, asked]).toEqual([[], []]);
  });
  it("stops at a refusal that nothing on the network explains, without asking the wallet again", async () => {
    const vm = await paidBattle();
    const { deps, log } = await browser(vm, vm.ana);
    deps.submit = async () => {
      log.push("signed");
      throw new Error("You declined in your wallet.");
    };
    await expect(finishBattle(deps)).rejects.toThrow("You declined");
    expect(log.filter((l) => l === "signed")).toHaveLength(1);
  });
  it("waits for a slow network to show what was signed before going on", async () => {
    const vm = await paidBattle();
    const { deps, log } = await browser(vm, vm.ana);
    const old = decodeRoom(vm.account(vm.common.room));
    let behind = 0;
    const submit = deps.submit;
    deps.submit = async (instructions) => {
      behind = 3;
      return submit(instructions);
    };
    const read = deps.read;
    let first = true;
    deps.read = async () => {
      if (behind-- > 0 && first) return old;
      if (vm.read().values[0]) first = false;
      return read();
    };
    expect(await finishBattle(deps)).toMatchObject({ winner: 0 });
    expect(log.filter((l) => l === "signed")).toHaveLength(2);
  });
  it("is offered to its two Players only, three minutes after the second payment and until the cutoff", async () => {
    const vm = await paidBattle();
    const { server } = await browser(vm, vm.ana);
    const room = vm.read();
    const paid = room.slots[0].limit - 11_700n;
    const cutoff = room.slots[0].limit - 3_600n;
    const on = (at: bigint, who = vm.ana.address, seen = room) => finishable(seen, who, at);
    expect([on(paid + 27n), on(paid + 179n), on(paid + 180n), on(cutoff), on(cutoff + 1n)]).toEqual([
      false,
      false,
      true,
      true,
      false,
    ]);
    expect(on(paid + 180n, vm.ben.address)).toBe(true);
    expect(on(paid + 180n, vm.server.address)).toBe(false);
    await server.value(0);
    await server.value(1);
    expect(on(paid + 180n, vm.ana.address, vm.read())).toBe(true);
    // With both values in, a Card can still be sent until the Slots' limit.
    const { limit } = room.slots[0];
    expect([on(cutoff + 1n), on(limit), on(limit + 1n)].map(Boolean)).toEqual([false, false, false]);
    const valued = vm.read();
    expect([cutoff + 1n, limit, limit + 1n].map((at) => on(at, vm.ben.address, valued))).toEqual([
      true,
      true,
      false,
    ]);
    await server.card(0, vm.ana.address);
    await server.card(1, vm.ana.address);
    expect(on(paid + 180n, vm.ana.address, vm.read())).toBe(false);
  });
});

it.skipIf(!built)(
  "reads a running Battle by its room's id, whichever of its on-chain rooms it is",
  async () => {
    const vm = await paidBattle();
    const found = vm.svm.getAccount(vm.common.room);
    if (!found.exists) throw new Error("no room");
    const account = {
      owner: found.programAddress,
      data: [Buffer.from(found.data).toString("base64"), "base64"],
    };
    const answers = (list: unknown[]) => readBattle(async () => ({ value: list }), "ab".repeat(32));
    expect((await answers([null, account, null, null]))?.seats[0].player).toBe(vm.ana.address);
    expect(await answers([null, { ...account, owner: vm.ana.address }, null, null])).toBeUndefined();
    expect(await readBattle(async () => ({ value: [account] }), "not-a-room")).toBeUndefined();
  },
);
it("works out the same on-chain rooms as the server's records", async () => {
  const id = "ab".repeat(32);
  const { createHash } = await import("node:crypto");
  const hex = (await roomIdsOf(id)).map((b) => Buffer.from(b).toString("hex"));
  expect(hex[0]).toBe(id);
  expect(hex[1]).toBe(createHash("sha256").update(`${id}:1`).digest("hex"));
});
