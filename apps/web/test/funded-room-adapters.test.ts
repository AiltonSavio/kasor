import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as sdk from "@kasor/sdk";
import {
  generateKeyPairSigner,
  getAddressDecoder,
  getAddressEncoder,
  getTransactionDecoder,
} from "@solana/kit";
import { expect, it, vi } from "vitest";
import { roomAddresses, roomChain, roomRpc, sendRoomTransaction } from "@/server/rooms/chain";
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
it("uses the dev Vault request bodies and keeps the opening receipt", async () => {
  const calls: Request[] = [];
  const vault = roomVault(async (url, init) => {
    calls.push(new Request(url, init));
    return Response.json(calls.length === 1 ? order : answer);
  });
  expect(await vault.generatePack(key(2), "code")).toEqual(order);
  expect(await vault.openPack(order.memo)).toEqual({ card: key(1), signature: "answer" });
  expect(calls.map((c) => [c.url, c.method])).toEqual(
    ["generatePack", "openPack"].map((name) => [`https://dev-gacha.collectorcrypt.com/api/${name}`, "POST"]),
  );
  expect(await Promise.all(calls.map((c) => c.json()))).toEqual([
    { playerAddress: key(2), packType: "code", turbo: false },
    { memo: order.memo },
  ]);
  expect(await vault.generationStatus(key(2), "code")).toBe("unknown");
  expect(await vault.openingStatus(order.memo)).toBe("opened");
});
it("does not infer absence from an unknown Vault reply", async () => {
  const v = roomVault(async () => Response.json({}, { status: 404 }));
  expect(await v.openingStatus("memo")).toBe("unknown");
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
    expect(readdirSync(dir)).toEqual([`${room}.json`]);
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
it("reads the delivery signature as finalized parsed JSON", async () => {
  const { chain, at, rpc } = await setup();
  rpc.mockResolvedValueOnce({ slot: 1 });
  expect(await chain.delivery(at.firstSlot, "memo", { card: key(3), signature: "sig" })).toEqual({
    card: key(3),
    transaction: { slot: 1 },
  });
  expect(rpc).toHaveBeenCalledWith("getTransaction", [
    "sig",
    { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 },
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
          "Program log: AnchorError occurred. Error Code: TokenFailure. Error Number: 1.",
          "Program log: AnchorError occurred. Error Code: RecipientAccountUnusable. Error Number: 2.",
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
                  "Program log: AnchorError occurred. Error Code: RecipientAccountUnusable. Error Number: 1.",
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
it("recovers a lost opening receipt only from a proven finalized delivery", async () => {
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
  rpc.mockResolvedValueOnce(history).mockResolvedValueOnce(tx);
  expect(await chain.delivery(at.firstSlot, "cc-1")).toEqual({ card: key(3), transaction: tx });
  rpc.mockResolvedValueOnce(history).mockResolvedValueOnce(tx);
  expect(await chain.delivery(at.secondSlot, "cc-1")).toBeUndefined();
});
