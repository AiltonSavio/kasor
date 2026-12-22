import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as sdk from "@kasor/sdk";
import {
  type Address,
  generateKeyPairSigner,
  getAddressDecoder,
  getAddressEncoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Instruction,
} from "@solana/kit";
import { expect, it, vi } from "vitest";
import { CC_API } from "@/lib/config";
import {
  entryTransaction,
  roomAddresses,
  roomChain,
  roomRpc,
  sendRoomTransaction,
} from "@/server/rooms/chain";
import { roomStore } from "@/server/rooms/store";
import { roomVault } from "@/server/rooms/vault";

const key = (i: number) => getAddressDecoder().decode(Buffer.alloc(32, i));
const enc = (i: number) => Buffer.alloc(32, i);
const roomId = enc(7);
const order = { transaction: "signed", memo: "cc-1", payMemo: "cc-1:open:v1" };
const answer = {
  success: true,
  nft_address: key(1),
  transactionSignature: "answer",
  nftWon: { id: key(1), content: { metadata: { name: "Card" } } },
};
it("uses the app Vault and partner key by default", async () => {
  const calls: Request[] = [];
  vi.stubEnv("CC_PARTNER_KEY", "test-partner");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push(new Request(url, init));
    return Response.json(order);
  });
  try {
    await roomVault().generatePack(key(2), "code");
    expect(calls[0].url).toBe(`${CC_API}/api/generatePack`);
    expect(calls[0].headers.get("x-api-key")).toBe("test-partner");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it("passes relative paths and Pack request bodies to the injected Vault client", async () => {
  const calls: unknown[] = [];
  const vault = roomVault(async (path, init) => {
    calls.push([path, init?.method, JSON.parse(String(init?.body))]);
    return Response.json(calls.length === 1 ? order : answer);
  });
  expect(await vault.generatePack(key(2), "code")).toEqual(order);
  expect(await vault.openPack(order.memo)).toEqual({ card: key(1), signature: "answer", name: "Card" });
  expect(calls).toEqual([
    ["/api/generatePack", "POST", { playerAddress: key(2), packType: "code", turbo: false }],
    ["/api/openPack", "POST", { memo: order.memo }],
  ]);
  expect(await vault.generationStatus(key(2), "code")).toBe("unknown");
  expect(await vault.openingStatus(order.memo)).toBe("opened");
});
it("never asks for a second Pack after an unknown reply, and asks again to open the one it paid for", async () => {
  const v = roomVault(async () => Response.json({}, { status: 404 }));
  expect(await v.generationStatus(key(2), "code")).toBe("unknown");
  expect(await v.openingStatus("memo")).toBe("absent");
  await expect(v.generatePack(key(2), "code")).rejects.toThrow();
});
it("bounds Vault and RPC calls", async () => {
  const stalled: typeof fetch = async (_, init) =>
    new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
  await expect(roomVault(stalled, 5).openPack("memo")).rejects.toMatchObject({ name: "TimeoutError" });
  await expect(roomRpc("http://localhost", stalled, 5)("getSlot", [])).rejects.toMatchObject({
    name: "TimeoutError",
  });
});
it("serializes workers and preserves both Slot writes through a failed callback and restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "room-"));
  try {
    const store = roomStore(dir);
    const room = key(2);
    const events: string[] = [];
    const record = { requestedAt: 2n ** 60n, pack: { price: 500000000n, code: "big" }, order };
    const first = store.exclusive(room, async () => {
      events.push("start");
      await Promise.all([store.save(room, 0, record), store.save(room, 1, { opened: true })]);
      events.push("end");
      throw Error("crash");
    });
    const next = store.exclusive(room, async () => {
      events.push("next");
    });
    await expect(first).rejects.toThrow("crash");
    await next;
    expect(events).toEqual(["start", "end", "next"]);
    expect(await roomStore(dir).read(room, 0)).toEqual(record);
    expect(await store.read(room, 1)).toEqual({ opened: true });
    expect(readdirSync(dir).sort()).toEqual([".room.lock", `${room}.json`]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
const acc = (owner: string, data: Buffer) => ({ owner, data: [data.toString("base64"), "base64"] });
async function setup() {
  const server = await generateKeyPairSigner();
  const player = await generateKeyPairSigner();
  const rpc = vi.fn(async (_method: string, _params: unknown): Promise<unknown> => null);
  const chain = await roomChain({ server, roomId, usdcMint: key(5), rpc, seatSigner: () => player });
  return { server, rpc, player, chain, at: await roomAddresses(roomId, key(5)) };
}
it("reads both Slot balances and vault in one finalized call", async () => {
  const { rpc, chain, at } = await setup();
  const data = Buffer.alloc(165);
  data.writeBigUInt64LE(500000000n, 64);
  enc(5).copy(data);
  rpc.mockResolvedValueOnce({ value: [null, null, acc(sdk.TOKEN_PROGRAM_ADDRESS, data), null, null] });
  expect(await chain.read(at.room)).toMatchObject({ balances: [500000000n, 0n], vault: 0n });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("getMultipleAccounts", [
    [at.room, at.allocation, at.firstSlotUsdc, at.secondSlotUsdc, at.vault],
    { commitment: "finalized", encoding: "base64" },
  ]);
});
it("locates Core and compressed Cards", async () => {
  const { chain, rpc } = await setup();
  rpc.mockResolvedValueOnce({
    value: acc(sdk.MPL_CORE_PROGRAM_ADDRESS, Buffer.concat([Buffer.of(1), enc(3), Buffer.of(2), enc(4)])),
  });
  expect(await chain.location(key(1))).toEqual({ owner: key(3), standard: "core" });
  rpc.mockResolvedValueOnce({ value: null }).mockResolvedValueOnce({
    id: key(1),
    burnt: false,
    interface: "MplBubblegumV2",
    compression: { compressed: true },
    ownership: { owner: key(2) },
  });
  expect(await chain.location(key(1))).toEqual({ owner: key(2), standard: "compressed" });
});
it.each(["pnft", "legacy"])("locates a %s by mint, metadata and token owner", async (standard) => {
  const { chain, rpc } = await setup();
  const metadata = Buffer.concat([
    Buffer.of(4),
    enc(0),
    enc(1),
    Buffer.alloc(18),
    Buffer.of(1, standard === "pnft" ? 4 : 0, 1, 1),
    Buffer.from(getAddressEncoder().encode(sdk.COLLECTOR_CRYPT_PNFT_COLLECTION)),
    Buffer.alloc(3),
  ]);
  const token = Buffer.alloc(165);
  enc(1).copy(token);
  enc(3).copy(token, 32);
  token.writeBigUInt64LE(1n, 64);
  rpc
    .mockResolvedValueOnce({ value: acc(sdk.TOKEN_PROGRAM_ADDRESS, Buffer.alloc(82)) })
    .mockResolvedValueOnce({ value: acc(sdk.TOKEN_METADATA_PROGRAM_ADDRESS, metadata) })
    .mockResolvedValueOnce({ value: [{ address: key(4), amount: "1" }] })
    .mockResolvedValueOnce({ value: acc(sdk.TOKEN_PROGRAM_ADDRESS, token) });
  expect(await chain.location(key(1))).toEqual({ standard, owner: key(3) });
});
const latest = { value: { blockhash: key(9), lastValidBlockHeight: 100 } };
it("signs open with both server and Player and maps finalized Anchor errors", async () => {
  const { chain, server, player, rpc } = await setup();
  rpc
    .mockResolvedValueOnce(latest)
    .mockResolvedValueOnce("sig")
    .mockResolvedValueOnce({
      meta: {
        err: {},
        logMessages: [
          `Program ${sdk.KASOR_ROOMS_PROGRAM_ADDRESS} invoke [1]`,
          `Program ${sdk.MPL_CORE_PROGRAM_ADDRESS} invoke [2]`,
          "Program log: AnchorError occurred. Error Code: TokenFailure. Error Number: 1.",
          `Program ${sdk.MPL_CORE_PROGRAM_ADDRESS} failed: custom program error: 0x1`,
          "Program log: AnchorError occurred. Error Code: RecipientAccountUnusable. Error Number: 2.",
          `Program ${sdk.KASOR_ROOMS_PROGRAM_ADDRESS} failed: custom program error: 0x2`,
        ],
      },
    });
  await expect(
    chain.openRoom({
      roomId,
      first: { player: player.address, mint: key(7) },
      packs: [
        { code: "a", price: 250000000n },
        { code: "b", price: 500000000n },
      ],
      entry: 375000000n,
    }),
  ).rejects.toMatchObject({ name: "RecipientAccountUnusable" });
  const wire = (rpc.mock.calls[1][1] as string[])[0];
  const tx = getTransactionDecoder().decode(Buffer.from(wire, "base64"));
  expect(Object.keys(tx.signatures)).toEqual([server.address, player.address]);
  expect(Object.values(tx.signatures).every(Boolean)).toBe(true);
});
it("maps preflight errors by Anchor name", async () => {
  const { server } = await setup();
  const rpc = roomRpc("http://localhost", async (_, init) =>
    Response.json(
      JSON.parse(String(init?.body)).method === "sendTransaction"
        ? {
            error: {
              message: "failed",
              data: {
                logs: [
                  `Program ${sdk.KASOR_ROOMS_PROGRAM_ADDRESS} invoke [1]`,
                  "Program log: AnchorError occurred. Error Code: RecipientAccountUnusable. Error Number: 1.",
                  `Program ${sdk.KASOR_ROOMS_PROGRAM_ADDRESS} failed: custom program error: 0x1`,
                ],
              },
            },
          }
        : { result: latest },
    ),
  );
  await expect(
    sendRoomTransaction(rpc, server, [
      sdk.getCompensateInstruction({ room: key(1), allocation: key(2), index: 0 }),
    ]),
  ).rejects.toMatchObject({ name: "RecipientAccountUnusable" });
});
it("shares the room queue across store instances and replaces the file by rename", async () => {
  const dir = mkdtempSync(join(tmpdir(), "room-"));
  try {
    const a = roomStore(dir),
      b = roomStore(dir);
    const room = key(5),
      file = join(dir, `${room}.json`);
    const events: string[] = [];
    await a.save(room, 0, { opened: true });
    const first = statSync(file).ino;
    await Promise.all([
      a.exclusive(room, async () => {
        events.push("start");
        await a.save(room, 1, { opened: true });
        events.push("end");
      }),
      b.exclusive(room, async () => {
        events.push("next");
      }),
    ]);
    expect(events).toEqual(["start", "end", "next"]);
    expect(statSync(file).ino).not.toBe(first);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
async function deliveryFixture() {
  const { chain, server, rpc, at } = await setup();
  const pack = Buffer.alloc(40);
  pack.write("a");
  const data = Buffer.concat([
    createHash("sha256").update("account:Room").digest().subarray(0, 8),
    Buffer.of(1, 3, 1, 0),
    roomId,
    Buffer.alloc(128),
    pack,
    pack,
    Buffer.alloc(8),
    Buffer.from(getAddressEncoder().encode(server.address)),
    enc(5),
    enc(6),
    enc(7),
    enc(8),
    enc(9),
    Buffer.alloc(64 + 346 + 64),
  ]);
  rpc.mockResolvedValueOnce({ value: [acc(sdk.KASOR_ROOMS_PROGRAM_ADDRESS, data), null, null, null, null] });
  await chain.read(at.room);
  const budget = { programId: "ComputeBudget111111111111111111111111111111" };
  const tx = {
    slot: 3,
    meta: { err: null },
    transaction: {
      signatures: ["sig"],
      message: {
        accountKeys: [{ pubkey: key(6), signer: true }],
        instructions: [
          budget,
          { programId: sdk.MPL_CORE_PROGRAM_ADDRESS, data: "24o", accounts: [key(3), 0, 0, 0, at.firstSlot] },
          {
            programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
            parsed: `cc-1:send:r${"a".repeat(64)}`,
          },
          budget,
        ],
      },
    },
  };
  const history = [{ memo: "[76] cc-1:send:r", signature: "sig", err: null }];
  return { chain, at, rpc, tx, history };
}
it("recovers a lost opening receipt only from a proven finalized delivery", async () => {
  const { chain, at, rpc, tx, history } = await deliveryFixture();
  rpc.mockResolvedValueOnce(history).mockResolvedValueOnce(tx);
  expect(await chain.delivery(at.firstSlot, "cc-1")).toEqual({ card: key(3), transaction: tx });
  rpc.mockResolvedValueOnce(history).mockResolvedValueOnce(tx);
  expect(await chain.delivery(at.secondSlot, "cc-1")).toBeUndefined();
});

it("reads the delivery signature as finalized parsed JSON", async () => {
  const { chain, at, rpc, tx } = await deliveryFixture();
  rpc.mockResolvedValueOnce(tx);
  expect(await chain.delivery(at.firstSlot, "cc-1", { card: key(3), signature: "sig" })).toEqual({
    card: key(3),
    transaction: tx,
  });
  expect(rpc).toHaveBeenLastCalledWith("getTransaction", [
    "sig",
    { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 },
  ]);
});
it.each(["missing", "wrong Card", "failed", "invalid signature", "mismatched signature"])(
  "falls back to proven history for a %s receipt",
  async (kind) => {
    const { chain, at, rpc, tx, history } = await deliveryFixture();
    if (kind === "invalid signature") rpc.mockRejectedValueOnce(Error("Invalid param"));
    else
      rpc.mockResolvedValueOnce(
        kind === "missing" ? null : kind === "failed" ? { ...tx, meta: { err: {} } } : tx,
      );
    rpc.mockResolvedValueOnce(history).mockResolvedValueOnce(tx);
    expect(
      await chain.delivery(at.firstSlot, "cc-1", {
        card: key(kind === "wrong Card" ? 4 : 3),
        signature: kind === "wrong Card" ? "sig" : "stale",
      }),
    ).toEqual({ card: key(3), transaction: tx });
    expect(rpc).toHaveBeenCalledWith("getSignaturesForAddress", expect.anything());
  },
);
it.each([true, undefined])("rejects compressed locations without a live leaf (burnt=%s)", async (burnt) => {
  const { chain, rpc } = await setup();
  rpc.mockResolvedValueOnce({ value: null }).mockResolvedValueOnce({
    id: key(1),
    burnt,
    interface: "MplBubblegumV2",
    compression: { compressed: true },
    ownership: { owner: key(2) },
  });
  expect(await chain.location(key(1))).toBeUndefined();
});
it.each([200, 202, 503])("only a successful waiting response allows another step (%i)", async (status) => {
  const fetchFn = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ code: "WAITING_FOR_WEBHOOK" }, { status }))
    .mockRejectedValue(Error("unexpected retry"));
  const vault = roomVault(fetchFn);
  await expect(vault.openPack(order.memo)).rejects.toMatchObject({
    name: status < 300 ? "PackPaymentNotSeen" : "Error",
  });
  expect(fetchFn).toHaveBeenCalledTimes(1);
});
it.each([false, true])("does not map an Anchor error outside the rooms frame (nested=%s)", async (nested) => {
  const logs = [
    ...(nested ? [`Program ${sdk.KASOR_ROOMS_PROGRAM_ADDRESS} invoke [1]`] : []),
    `Program ${sdk.MPL_CORE_PROGRAM_ADDRESS} invoke [${nested ? 2 : 1}]`,
    "Program log: AnchorError occurred. Error Code: RecipientAccountUnusable. Error Number: 6000.",
    `Program ${sdk.MPL_CORE_PROGRAM_ADDRESS} failed: custom program error: 0x1770`,
    ...(nested ? [`Program ${sdk.KASOR_ROOMS_PROGRAM_ADDRESS} failed: custom program error: 0x1770`] : []),
  ];
  const rpc = roomRpc("http://localhost", async () =>
    Response.json({ error: { message: "failure", data: { logs } } }),
  );
  await expect(rpc("sendTransaction", [])).rejects.toMatchObject({ name: "RoomTransactionFailed" });
});
it("locks out a second process, reclaims a dead PID and releases on exit", () => {
  const dir = mkdtempSync(join(tmpdir(), "lock-"));
  try {
    const file = join(dir, ".room.lock");
    const run = () =>
      spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          `
 import {roomStore} from "./src/server/rooms/store.ts";
 import {readFileSync} from "node:fs";
 try{
 roomStore(${JSON.stringify(dir)});
 process.exitCode=Number(readFileSync(${JSON.stringify(file)},"utf8"))===process.pid?10:11;
 }catch(e){if(e.name!=="RoomStoreLocked")throw e;process.exitCode=12}`,
        ],
        { encoding: "utf8", timeout: 10000 },
      );
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    writeFileSync(file, String(dead));
    const child = run();
    expect(child.status, child.stderr).toBe(10);
    expect(readdirSync(dir)).toEqual([]);
    roomStore(dir);
    const blocked = run();
    expect(blocked.status, blocked.stderr).toBe(12);
    expect(Number(readFileSync(file, "utf8"))).toBe(process.pid);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
it("syncs the temp file before rename and the directory afterwards", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sync-"));
  const store = roomStore(dir);
  const calls: string[] = [];
  const sync = fs.fsyncSync;
  const spy = vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => {
    calls.push(
      statSync(join(dir, ".")).ino === fs.fstatSync(fd).ino
        ? "directory"
        : fs.existsSync(join(dir, `${key(1)}.json`))
          ? "renamed"
          : "temp",
    );
    sync(fd);
  });
  try {
    await store.save(key(1), 0, { opened: true });
    expect(calls).toEqual(["temp", "directory"]);
  } finally {
    spy.mockRestore();
    rmSync(dir, { recursive: true });
  }
});
it("knows an opening that sent the Card past its Slot from one that is not final yet", async () => {
  const { chain, at, rpc, tx } = await deliveryFixture();
  const receipt = { card: key(3), signature: "sig" };
  rpc.mockResolvedValueOnce(null);
  expect(await chain.strayed(at.firstSlot, "cc-1", receipt)).toBe(false);
  rpc.mockResolvedValueOnce(tx);
  expect(await chain.strayed(at.firstSlot, "cc-1", receipt)).toBe(false);
  rpc.mockResolvedValueOnce(tx);
  expect(await chain.strayed(at.secondSlot, "cc-1", receipt)).toBe(true);
});
/** A Battle as the program keeps it, with both Packs paid. */
function battleRoom(server: string, player: string, values: [bigint, bigint]) {
  const encode = (a: string) => Buffer.from(getAddressEncoder().encode(a as Address));
  const u64 = (n: bigint) => Buffer.from(new BigUint64Array([n]).buffer);
  const pack = Buffer.alloc(32);
  pack.write("a");
  const slot = (card: number) =>
    Buffer.concat([Buffer.of(1), u64(100n), u64(11800n), Buffer.alloc(123), Buffer.of(0), enc(card)]);
  return Buffer.concat([
    createHash("sha256").update("account:Room").digest().subarray(0, 8),
    Buffer.of(1, 5, 1, 0),
    roomId,
    encode(player),
    enc(21),
    enc(22),
    enc(23),
    ...[pack, u64(25000000n), pack, u64(25000000n)],
    u64(25000000n),
    encode(server),
    ...[5, 6, 7, 8, 9].map(enc),
    Buffer.alloc(40),
    u64(50000000n),
    Buffer.alloc(16),
    slot(31),
    slot(0),
    Buffer.of(1),
    ...values.map(u64),
    Buffer.alloc(47),
  ]);
}
async function battle(values: [bigint, bigint] = [31000000n, 0n]) {
  const w = await setup();
  const room = acc(sdk.KASOR_ROOMS_PROGRAM_ADDRESS, battleRoom(w.server.address, w.player.address, values));
  w.rpc.mockResolvedValueOnce({ value: [room, null, null, null, null] });
  const { room: view } = await w.chain.read(w.at.room);
  const seat = { player: w.player.address, mint: key(7) };
  const pack = { code: "a", price: 25000000n };
  const packs: [typeof pack, typeof pack] = [pack, pack];
  const offer = { roomId, mode: "battle" as const, first: seat, packs, entry: 25000000n };
  /** The instructions of the one transaction a step sends. */
  async function sends(step: () => Promise<unknown>, account?: unknown) {
    w.rpc.mockClear();
    if (account) w.rpc.mockResolvedValueOnce(account);
    w.rpc
      .mockResolvedValueOnce(latest)
      .mockResolvedValueOnce("sig")
      .mockResolvedValueOnce({ meta: { err: null } });
    await step();
    const [wire] = w.rpc.mock.calls.flatMap(([method, params]) =>
      method === "sendTransaction" ? [(params as string[])[0]] : [],
    );
    return instructionsOf(Buffer.from(wire, "base64"));
  }
  return { ...w, view, seat, pack, offer, sends };
}
function instructionsOf(wire: Uint8Array) {
  const { messageBytes } = getTransactionDecoder().decode(wire);
  const message = getCompiledTransactionMessageDecoder().decode(messageBytes);
  if (message.version === "legacy" || !("instructions" in message)) throw Error("Not a v0 message");
  return message.instructions.map((ix) => ({
    program: message.staticAccounts[ix.programAddressIndex],
    accounts: (ix.accountIndices ?? []).map((i) => message.staticAccounts[i]),
    data: Buffer.from(ix.data ?? []).toString("hex"),
  }));
}
const plain = (ix: Instruction) => ({
  program: ix.programAddress,
  accounts: (ix.accounts ?? []).map((a) => a.address),
  data: Buffer.from(ix.data ?? []).toString("hex"),
});
it("reads a Battle's mode, state and values", async () => {
  const { view } = await battle();
  expect(view).toMatchObject({ mode: "battle", state: "Battle", values: [31000000n, 0n] });
  expect(view?.slots[0]).toMatchObject({ state: "Paid", card: key(31), standard: undefined });
});
it("opens a Battle with its one Pack, from the server and from the Player's own wallet", async () => {
  const { at, server, player, pack, seat, offer, rpc, sends, chain } = await battle();
  const playerUsdc = await sdk.findSlotUsdcAddress(player.address, key(5));
  const wanted = plain(
    sdk.getOpenBattleInstruction({ ...at, roomId, player, server, playerUsdc, mint: key(7), pack }),
  );
  expect((await sends(() => chain.openRoom(offer))).at(-1)).toEqual(wanted);
  rpc.mockResolvedValueOnce(latest);
  const asked = { kind: "open" as const, offer, seat, usdcMint: key(5), server: server.address };
  const { transaction } = await entryTransaction(rpc, asked);
  expect(instructionsOf(transaction).at(-1)).toEqual(wanted);
});
it("joins a Battle as a Battle, from the server and from the Player's own wallet", async () => {
  const { at, server, player, seat, offer, rpc, sends, chain } = await battle();
  const playerUsdc = await sdk.findSlotUsdcAddress(player.address, key(5));
  const wanted = plain(sdk.getJoinBattleInstruction({ ...at, player, server, playerUsdc, mint: key(7) }));
  expect((await sends(() => chain.joinRoom(at.room, seat))).at(-1)).toEqual(wanted);
  rpc.mockResolvedValueOnce(latest);
  const asked = { kind: "join" as const, offer, seat, usdcMint: key(5), server: server.address };
  const { transaction } = await entryTransaction(rpc, asked);
  expect(instructionsOf(transaction).at(-1)).toEqual(wanted);
});
it("sends a price with the Vault's own signature, at the place the program is told to look", async () => {
  const { at, sends, chain } = await battle();
  const verification = Buffer.alloc(144, 6);
  const price = { card: key(1), holder: key(2), destination: key(3), price: 31000000n };
  const sent = await sends(() =>
    chain.recordValue(at.room, 1, {
      ...price,
      expiresAt: 1766361600,
      quoteId: "18446744073709551615",
      verification: verification.toString("base64"),
    }),
  );
  const ed25519Index = sent.findIndex((ix) => ix.data === verification.toString("hex"));
  expect(sent[ed25519Index]).toMatchObject({
    program: "Ed25519SigVerify111111111111111111111111111",
    accounts: [],
  });
  expect(sent.at(-1)).toEqual(
    plain(
      sdk.getRecordValueInstruction({
        ...price,
        room: at.room,
        index: 1,
        expiresAt: 1766361600n,
        quoteId: 18446744073709551615n,
        ed25519Index,
      }),
    ),
  );
});
it("sends a Battle's Card to the Seat it is told, and lists no Allocation", async () => {
  const { at, server, player, sends, chain } = await battle([31000000n, 22000000n]);
  const core = {
    value: acc(sdk.MPL_CORE_PROGRAM_ADDRESS, Buffer.concat([Buffer.of(1), enc(3), Buffer.of(2), enc(4)])),
  };
  const card = { card: key(1), standard: "core" as const };
  const wanted = sdk.getDeliverCoreInstruction({
    ...at,
    allocation: undefined,
    caller: server,
    slot: at.secondSlot,
    index: 1,
    card: key(1),
    collection: key(4),
    recipient: player.address,
  });
  expect((await sends(() => chain.deliver(at.room, 1, card, 0), core)).at(-1)).toEqual(plain(wanted));
  await expect(chain.deliver(at.room, 1, card)).rejects.toThrow("NotDecided");
});
it("holds a Battle's Card and sends it to its winner without an Allocation", async () => {
  const { at, server, player, sends, chain } = await battle([31000000n, 22000000n]);
  const card = { card: key(1), standard: "legacy" as const };
  const args = {
    ...at,
    allocation: undefined,
    caller: server,
    slot: at.secondSlot,
    index: 1 as const,
    card: key(1),
  };
  expect((await sends(() => chain.hold(at.room, 1, card, 0))).at(-1)).toEqual(
    plain(await sdk.getHoldLegacyInstruction(args)),
  );
  expect((await sends(() => chain.sendHeld(at.room, 1, card, player.address))).at(-1)).toEqual(
    plain(await sdk.getSendLegacyInstruction({ ...args, recipient: player.address })),
  );
});
it("owes a Battle's late Pack without an Allocation", async () => {
  const { at, sends, chain } = await battle();
  expect((await sends(() => chain.compensate(at.room, 1))).at(-1)).toEqual(
    plain(sdk.getCompensateInstruction({ room: at.room, index: 1 })),
  );
});
