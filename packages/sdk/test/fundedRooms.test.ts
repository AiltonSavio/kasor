import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  getTransactionEncoder,
  type Instruction,
  lamports,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
} from "@solana/kit";
import { expect, it, vi } from "vitest";
import * as sdk from "../src";

const tag = (s: string) => createHash("sha256").update(s).digest().subarray(0, 8);
const raw = (i: number) => Buffer.alloc(32, i);
const key = (i: number) => getAddressDecoder().decode(raw(i));
const signer = (i: number) => createNoopSigner(key(i));
const num = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(n);
  return b;
};
const code = (s: string) => {
  const b = Buffer.alloc(32);
  b.write(s);
  return b;
};
const parties = {
  server: key(1),
  usdcMint: key(2),
  vaultSigner: key(3),
  vaultTreasury: key(4),
  collection: key(5),
  treasury: key(6),
};
const partyBytes = Buffer.concat([1, 2, 3, 4, 5, 6].map(raw));
const settings = { parties, largestPrice: 70n, paused: true };
const settingsBytes = Buffer.concat([partyBytes, num(70n), Buffer.of(1)]);
const packs: [sdk.RoomPack, sdk.RoomPack] = [
  { code: "A", price: 25n },
  { code: "BC", price: 51n },
];
const packBytes = Buffer.concat([code("A"), num(25n), code("BC"), num(51n)]);
const poolBytes = Buffer.concat([
  tag("account:MysteryPool"),
  Buffer.of(253),
  raw(8),
  settingsBytes,
  num(76n),
]);
const slot = (state: number, n: number, standard = sdk.STANDARD_CORE) =>
  Buffer.concat([
    Buffer.of(state),
    num(9n),
    num(8109n),
    Buffer.of(2),
    Buffer.from("cc"),
    Buffer.alloc(120),
    Buffer.of(standard),
    raw(n),
  ]);
const roomWith = (first: Buffer) =>
  Buffer.concat([
    tag("account:Room"),
    Buffer.of(254, 3, 1, 0),
    raw(7),
    raw(8),
    raw(9),
    raw(10),
    raw(11),
    packBytes,
    num(38n),
    partyBytes,
    ...[-1n, 2n, 3n, 4n, 5n, 51n, 0n, 51n].map(num),
    first,
    slot(3, 13),
    Buffer.alloc(64, 14),
  ]);
const roomBytes = roomWith(slot(2, 12));
it.each([
  [0, "core"],
  [1, "pnft"],
  [2, "legacy"],
  [3, "compressed"],
] as const)("decodes the shared Card standard %i as %s", (code, standard) => {
  const state = standard === "pnft" || standard === "legacy" ? "Held" : "Delivered";
  const data = roomWith(slot(state === "Held" ? 6 : 2, 12, code));
  expect(sdk.decodeRoom(data).slots[0]).toMatchObject({ state, standard, card: key(12) });
});
it("rejects a Slot with an unknown Card standard", () => {
  const data = roomWith(slot(2, 12, sdk.STANDARD_COMPRESSED + 1));
  expect(() => sdk.decodeRoom(data)).toThrowError(expect.objectContaining({ name: "InvalidSlot" }));
});
it("reads the Mystery pool and both Slots at their Borsh offsets", () => {
  expect(sdk.decodeMysteryPool(poolBytes)).toEqual({ bump: 253, admin: key(8), settings, reserved: 76n });
  const common = { paidAt: 9n, limit: 8109n, memo: "cc", standard: "core" };
  expect(sdk.decodeRoom(roomBytes)).toEqual({
    bump: 254,
    state: "Requested",
    ruleVersion: 1,
    room: raw(7),
    seats: [
      { player: key(8), mint: key(9) },
      { player: key(10), mint: key(11) },
    ],
    packs,
    entry: 38n,
    parties,
    openedAt: -1n,
    joinCutoff: 2n,
    lockedAt: 3n,
    orderCutoff: 4n,
    requestCutoff: 5n,
    reserveLeft: 51n,
    owed: [0n, 51n],
    slots: [
      { ...common, state: "Delivered", card: key(12) },
      { ...common, state: "Compensated", card: key(13) },
    ],
    reserved: Buffer.alloc(64, 14),
  });
});
it("refuses wrong account discriminators and unknown states", () => {
  for (const [decode, data, name] of [
    [sdk.decodeRoom, roomBytes, "InvalidRoom"],
    [sdk.decodeMysteryPool, poolBytes, "InvalidMysteryPool"],
  ] as const) {
    expect(() => decode(Buffer.alloc(data.length))).toThrowError(expect.objectContaining({ name }));
  }
  const bad = Buffer.from(roomBytes);
  bad[9] = 255;
  expect(() => sdk.decodeRoom(bad)).toThrowError(expect.objectContaining({ name: "InvalidRoom" }));
  bad[9] = 2;
  bad[bad.length - 64 - 173] = 255;
  expect(() => sdk.decodeRoom(bad)).toThrowError(expect.objectContaining({ name: "InvalidSlot" }));
});
it("derives each funded address from its own seed", async () => {
  const derive = async (...seeds: (string | Uint8Array)[]) =>
    (await getProgramDerivedAddress({ programAddress: sdk.KASOR_ROOMS_PROGRAM_ADDRESS, seeds }))[0];
  const room = await sdk.findRoomAddress(raw(7));
  const enc = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
  expect(room).toBe(await derive("room", raw(7)));
  expect(await sdk.findRoomVaultAddress(room)).toBe(await derive("room-usdc", enc(room)));
  expect(await sdk.findMysteryPoolAddress()).toBe(await derive("mystery-pool"));
  expect(await sdk.findMysteryPoolUsdcAddress()).toBe(await derive("mystery-usdc"));
  expect(await sdk.findFundedAllocationAddress(raw(7))).toBe(
    await derive("allocation", Buffer.of(1), raw(7)),
  );
  for (const i of [0, 1] as const)
    expect(await sdk.findSlotAddress(room, i)).toBe(await derive("slot", enc(room), Buffer.of(i)));
  expect(() => sdk.findRoomAddress(raw(1).slice(1))).toThrowError(
    expect.objectContaining({ name: "InvalidRoomId" }),
  );
});

const a = {
  ...parties,
  settings,
  packs,
  roomId: raw(7),
  entry: 38n,
  amount: 65n,
  seat: 1,
  index: 1,
  admin: signer(7),
  newAdmin: key(8),
  programData: key(9),
  pool: key(10),
  poolUsdc: key(11),
  funder: signer(12),
  funderUsdc: key(13),
  destination: key(14),
  player: signer(15),
  server: signer(1),
  room: key(16),
  vault: key(17),
  playerUsdc: key(18),
  mint: key(19),
  payer: signer(20),
  firstSlot: key(21),
  firstSlotUsdc: key(22),
  secondSlot: key(23),
  secondSlotUsdc: key(24),
  slot: key(25),
  slotUsdc: key(26),
  allocation: key(27),
  caller: signer(28),
  card: key(29),
  recipient: key(30),
  callerUsdc: key(31),
  assignee: signer(32),
} as const;
const refund = { ...a, player: a.player.address };
const known: Record<string, Address> = {
  program: sdk.KASOR_ROOMS_PROGRAM_ADDRESS,
  system: key(0),
  token: sdk.TOKEN_PROGRAM_ADDRESS,
  ata: sdk.ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  core: sdk.MPL_CORE_PROGRAM_ADDRESS,
  ix: address("Sysvar1nstructions1111111111111111111111111"),
  identity: sdk.ROOMS_IDENTITY_ADDRESS,
  queue: sdk.VRF_QUEUE_ADDRESS,
  vrf: sdk.VRF_PROGRAM_ADDRESS,
  hashes: address("SysvarS1otHashes111111111111111111111111111"),
};
const slotToken = await sdk.findPnftTokenAddress(a.slot, a.card);
const recipientToken = await sdk.findPnftTokenAddress(a.recipient, a.card);
Object.assign(known, {
  metadata: await sdk.findPnftMetadataAddress(a.card),
  edition: await sdk.findPnftEditionAddress(a.card),
  slotToken,
  recipientToken,
  slotRecord: await sdk.findTokenRecordAddress(a.card, slotToken),
  recipientRecord: await sdk.findTokenRecordAddress(a.card, recipientToken),
  tm: sdk.TOKEN_METADATA_PROGRAM_ADDRESS,
  auth: sdk.AUTH_RULES_PROGRAM_ADDRESS,
  treeConfig: await sdk.findTreeConfigAddress(key(41)),
  bubblegum: sdk.BUBBLEGUM_PROGRAM_ADDRESS,
  compression: sdk.ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
  noop: sdk.NOOP_PROGRAM_ADDRESS,
});
const compressed = {
  ...a,
  card: {
    card: a.card,
    tree: key(41),
    delegate: key(42),
    owner: a.slot,
    collection: key(43),
    locked: false,
    proof: [key(44), key(45)],
    leaf: {
      root: raw(1),
      dataHash: raw(2),
      creatorHash: raw(3),
      assetDataHash: raw(4),
      flags: 5,
      nonce: 0x100000006n,
      index: 0x708,
    },
  },
};
const leafArgs = Buffer.concat([
  Buffer.of(1),
  raw(1),
  raw(2),
  raw(3),
  raw(4),
  Buffer.of(5),
  num(0x100000006n),
  Buffer.of(8, 7, 0, 0),
]);
const assignedLedger = "!28 +16 27 25 +17 +10 +11 program 2 token";
const swapLedger = "!28 +16 27 25 +17 +10 +11 +31 2 token";
const releaseLedger = "!28 +16 program 25 +17 +10 +11 program 2 token";
const pnft = " 29 +metadata edition +slotToken +slotRecord 33";
const pnftTo = " 30 +recipientToken +recipientRecord ata system ix tm auth";
const legacy = " 29 +metadata edition +slotToken";
const legacyTo = " 30 +recipientToken ata system ix tm";
const compressedTo = " 30 42 +treeConfig +41 43 system bubblegum compression noop 44 45";
// Rust field order. Bare accounts are readonly, + writable, * signer, ! writable signer.
const table: [string, Instruction | (() => Promise<Instruction>), string, Buffer?][] = [
  ["init_pool", sdk.getInitMysteryPoolInstruction(a), "!7 program 9 +10 2 +11 token system", settingsBytes],
  ["set_pool", sdk.getSetMysteryPoolInstruction(a), "*7 +10", Buffer.concat([settingsBytes, raw(8)])],
  ["fund_pool", sdk.getFundMysteryPoolInstruction(a), "*12 10 +11 +13 2 token", num(65n)],
  ["withdraw_pool", sdk.getWithdrawMysteryPoolInstruction(a), "*7 10 +11 +14 2 token", num(65n)],
  [
    "open_room",
    sdk.getOpenRoomInstruction(a),
    "*15 !1 10 +16 +17 +18 2 token system",
    Buffer.concat([raw(7), packBytes, num(38n), raw(19)]),
  ],
  ["leave_room", sdk.getLeaveRoomInstruction(a), "*15 +16 +17 +18 2 token"],
  ["expire_room", sdk.getExpireFundedRoomInstruction(refund), "!20 +16 +17 15 +18 2 token ata system"],
  [
    "join_room",
    sdk.getJoinRoomInstruction(a),
    "*15 !1 +10 +11 +16 +17 +18 21 +22 23 +24 2 token ata system",
    raw(19),
  ],
  ["pay_slot", sdk.getPaySlotInstruction(a), "*1 +16 25 +26 +4 2 token ix", Buffer.of(1)],
  [
    "request_room_assignment",
    sdk.getRequestRoomAssignmentInstruction(a),
    "!20 +16 +27 identity +queue vrf hashes system",
  ],
  ["unwind_room", sdk.getUnwindRoomInstruction(a), "+16 27 10 +11 21 +22 23 +24 2 token"],
  [
    "unwind_room",
    sdk.getUnwindRoomInstruction({ ...a, allocation: undefined }),
    "+16 program 10 +11 21 +22 23 +24 2 token",
  ],
  ["pay_owed", sdk.getPayOwedInstruction(refund), "!20 +16 +17 +10 15 +18 2 token ata system", Buffer.of(1)],
  [
    "deliver_core",
    sdk.getDeliverCoreInstruction(a),
    "!28 +16 27 25 +17 +10 +11 program 2 token +29 5 30 core system",
    Buffer.of(1),
  ],
  ["compensate", sdk.getCompensateInstruction(a), "+16 27", Buffer.of(1)],
  [
    "swap_back_core",
    sdk.getSwapBackCoreInstruction(a),
    "!28 +16 27 25 +17 +10 +11 +31 2 token +29 5 30 core system",
    Buffer.of(1),
  ],
  ["give_up", sdk.getGiveUpInstruction(a), "*32 +16 27", Buffer.of(1)],
  [
    "release_core",
    sdk.getReleaseCoreInstruction(a),
    "!28 +16 program 25 +17 +10 +11 program 2 token +29 5 30 core system",
    Buffer.of(1),
  ],
  [
    "deliver_pnft",
    () => sdk.getDeliverPnftInstruction({ ...a, ruleSet: key(33) }),
    assignedLedger + pnft + pnftTo,
    Buffer.of(1),
  ],
  [
    "hold_pnft",
    () => sdk.getHoldPnftInstruction({ ...a, ruleSet: null }),
    `${assignedLedger} 29 +metadata edition +slotToken +slotRecord program`,
    Buffer.of(1),
  ],
  [
    "send_pnft",
    () => sdk.getSendPnftInstruction({ ...a, ruleSet: key(33) }),
    assignedLedger + pnft + pnftTo,
    Buffer.of(1),
  ],
  [
    "swap_back_pnft",
    () => sdk.getSwapBackPnftInstruction({ ...a, ruleSet: key(33) }),
    swapLedger + pnft + pnftTo,
    Buffer.of(1),
  ],
  [
    "release_pnft",
    () => sdk.getReleasePnftInstruction({ ...a, ruleSet: key(33) }),
    releaseLedger + pnft + pnftTo,
    Buffer.of(1),
  ],
  [
    "deliver_legacy",
    () => sdk.getDeliverLegacyInstruction(a),
    assignedLedger + legacy + legacyTo,
    Buffer.of(1),
  ],
  ["hold_legacy", () => sdk.getHoldLegacyInstruction(a), assignedLedger + legacy, Buffer.of(1)],
  ["send_legacy", () => sdk.getSendLegacyInstruction(a), assignedLedger + legacy + legacyTo, Buffer.of(1)],
  [
    "swap_back_legacy",
    () => sdk.getSwapBackLegacyInstruction(a),
    swapLedger + legacy + legacyTo,
    Buffer.of(1),
  ],
  [
    "release_legacy",
    () => sdk.getReleaseLegacyInstruction(a),
    releaseLedger + legacy + legacyTo,
    Buffer.of(1),
  ],
  [
    "deliver_compressed",
    () => sdk.getDeliverCompressedInstruction(compressed),
    assignedLedger + compressedTo,
    leafArgs,
  ],
  [
    "swap_back_compressed",
    () => sdk.getSwapBackCompressedInstruction(compressed),
    swapLedger + compressedTo,
    leafArgs,
  ],
  [
    "release_compressed",
    () => sdk.getReleaseCompressedInstruction(compressed),
    releaseLedger + compressedTo,
    leafArgs,
  ],
  ["sweep_slot", sdk.getSweepSlotInstruction(a), "16 25 +26 +11 2 token", Buffer.of(1)],
  ["sweep_room", sdk.getSweepRoomInstruction(a), "16 +17 +11 2 token"],
];
for (const [name, build, layout, args = Buffer.alloc(0)] of table)
  it(`${name} ${layout}`, async () => {
    const ix = typeof build === "function" ? await build() : build;
    expect(ix.programAddress).toBe(sdk.KASOR_ROOMS_PROGRAM_ADDRESS);
    expect(Buffer.from(ix.data ?? [])).toEqual(Buffer.concat([tag(`global:${name}`), args]));
    expect(ix.accounts?.map((m) => [m.address, m.role])).toEqual(
      layout.split(" ").map((s) => {
        const role = Math.max(0, " +*!".indexOf(s[0]));
        const k = s.slice(role ? 1 : 0);
        return [known[k] ?? key(Number(k)), role];
      }),
    );
  });
type Answer = {
  buyer: string;
  source: string;
  mint: string;
  treasury: string;
  price: number;
  feePayer: string;
  transaction: string;
  payMemo: string;
  machine: string;
};
const answers: Answer[] = JSON.parse(
  readFileSync(
    new URL("../../../programs/kasor_rooms/tests/fixtures/pack-messages.json", import.meta.url),
    "utf8",
  ),
).packs;
function payment(f: Answer) {
  return {
    server: a.server,
    room: a.room,
    index: f.price === 25000000 ? (0 as const) : (1 as const),
    slot: address(f.buyer),
    slotUsdc: address(f.source),
    usdcMint: address(f.mint),
    vaultTreasury: address(f.treasury),
    price: BigInt(f.price),
    vaultSigner: address(f.feePayer),
    transaction: f.transaction,
    payMemo: f.payMemo,
  };
}
// The captured buyers use probe seeds. Build the same legacy layout with real Slot PDAs.
async function synthetic(f: Answer) {
  const template = payment(f);
  const room = await sdk.findRoomAddress(raw(55));
  const slot = await sdk.findSlotAddress(room, template.index);
  const slotUsdc = await sdk.findSlotUsdcAddress(slot, template.usdcMint);
  const keys = [
    template.vaultSigner,
    slot,
    slotUsdc,
    template.vaultTreasury,
    address("ComputeBudget111111111111111111111111111111"),
    template.usdcMint,
    address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    sdk.TOKEN_PROGRAM_ADDRESS,
  ];
  const message = Buffer.concat([
    Buffer.of(2, 1, 4, 8),
    ...keys.map((k) => Buffer.from(getAddressEncoder().encode(k))),
    raw(0),
    Buffer.of(4, 4, 0, 5, 2, 128, 56, 1, 0, 6, 0, f.payMemo.length),
    Buffer.from(f.payMemo),
    Buffer.of(7, 5, 2, 5, 3, 1, 1, 10, 12),
    num(template.price),
    Buffer.of(6, 4, 0, 9, 3),
    num(20000n),
  ]);
  // Kit decodes an all-zero signature as absent.
  const wire = Buffer.concat([Buffer.of(2), Buffer.alloc(64, 1), Buffer.alloc(64), message]);
  return { ...template, room, slot, slotUsdc, transaction: wire.toString("base64") };
}
it.each(answers)("$machine probe buyer cannot pay a funded Slot", async (f) => {
  await expect(sdk.paySlotInstructions(payment(f))).rejects.toMatchObject({ name: "PackNotForSlot" });
});
it.each(answers)("$machine payment is 1201 bytes in one legacy packet", async (f) => {
  const input = await synthetic(f);
  const verify = vi.spyOn(crypto.subtle, "verify").mockResolvedValueOnce(true);
  const list = await sdk.paySlotInstructions(input).finally(() => verify.mockRestore());
  expect(list.map((i) => i.programAddress)).toEqual([
    "ComputeBudget111111111111111111111111111111",
    "Ed25519SigVerify111111111111111111111111111",
    "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
    known.program,
  ]);
  const wire = Buffer.from(input.transaction, "base64");
  expect(wire.length).toBe(Buffer.from(f.transaction, "base64").length);
  expect(Buffer.from(list[1].data ?? [])).toEqual(
    Buffer.concat([
      Buffer.from("01003000ffff1000ffff7000c301ffff", "hex"),
      Buffer.from(getAddressEncoder().encode(input.vaultSigner)),
      wire.subarray(1, 65),
      wire.subarray(129),
    ]),
  );
  expect(Buffer.from(list[2].data ?? []).toString()).toBe(f.payMemo);
  expect(list[3]).toEqual(sdk.getPaySlotInstruction(input));
  const tx = compileTransaction(
    pipe(
      createTransactionMessage({ version: "legacy" }),
      (m) => setTransactionMessageFeePayer(a.server.address, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: blockhash(key(0)), lastValidBlockHeight: 1n },
          m,
        ),
      (m) => appendTransactionMessageInstructions(list, m),
    ),
  );
  expect(Object.keys(tx.signatures)).toEqual([a.server.address]);
  const size = getTransactionEncoder().encode(tx).length;
  expect(size, `payment size ${size}`).toBe(1201);
  expect(size).toBeLessThanOrEqual(1232);
});
const input = payment(answers[0]);

it.each([
  ["PackNotForSlot", { slot: key(7) }],
  ["PackNotForSlot", { slotUsdc: key(8) }],
  ["WrongMint", { usdcMint: key(9) }],
  ["PackNotForVault", { vaultTreasury: key(10) }],
  ["PackPriceMismatch", { price: 1n }],
  ["MemoMismatch", { payMemo: answers[1].payMemo }],
  ["PackNotSignedByVault", { vaultSigner: key(13) }],
  ["PackNotSignedByVault", {}],
  ["PackMalformed", { transaction: "AA==" }],
] as const)("refuses %s case %#", async (name, change) => {
  await expect(
    sdk.paySlotInstructions({ ...(await synthetic(answers[0])), ...change }),
  ).rejects.toMatchObject({ name });
});

it.each([{ index: 1 as const }, { room: key(15) }])("refuses another Slot or Room %#", async (change) => {
  const valid = await synthetic(answers[0]);
  await expect(sdk.paySlotInstructions({ ...valid, ...change })).rejects.toMatchObject({
    name: "PackNotForSlot",
  });
});
it.each([
  ["trailing byte", 451, 1],
  ["version", 0, 128],
  ["header", 1, 0],
  ["instruction count", 292, 3],
  ["budget program", 293, 6],
  ["budget opcode", 296, 3],
  ["memo program", 301, 4],
  ["memo accounts", 302, 1],
  ["UUID", 307, 65],
  ["terms", 420, 65],
  ["transfer program", 421, 4],
  ["transfer count", 422, 3],
  ["unknown key", 423, 255],
  ["authority", 426, 2],
  ["extra signer", 427, 2],
  ["transfer opcode", 429, 3],
  ["decimals", 438, 9],
  ["price opcode", 442, 2],
] as const)("PackMalformed for %s", async (_, offset, value) => {
  const a = await synthetic(answers[0]);
  const wire = Buffer.concat([Buffer.from(a.transaction, "base64"), Buffer.alloc(offset === 451 ? 1 : 0)]);
  wire[129 + offset] = value;
  await expect(sdk.paySlotInstructions({ ...a, transaction: wire.toString("base64") })).rejects.toMatchObject(
    { name: "PackMalformed" },
  );
});
const binary = new URL("../../../target/deploy/kasor_rooms.so", import.meta.url);
it.skipIf(!existsSync(binary))("LiteSVM pays one Slot, unwinds and returns both Entries", async () => {
  const { LiteSVM } = await import("litesvm");
  const {
    fixtureAccount,
    makeUpgradeable,
    send,
    setTokenAccount,
    tokenBalance,
    usdcAccountOf,
    USDC_MINT: usdcMint,
    USDC,
  } = await import("./litesvm");
  const { getSetComputeUnitLimitInstruction } = await import("@solana-program/compute-budget");
  const svm = new LiteSVM();
  const server = await generateKeyPairSigner(),
    ana = await generateKeyPairSigner(),
    ben = await generateKeyPairSigner(),
    vaultSigner = await generateKeyPairSigner();
  const program = sdk.KASOR_ROOMS_PROGRAM_ADDRESS;
  const elf = new Uint8Array(readFileSync(binary));
  svm.addProgram(program, elf);
  await makeUpgradeable(svm, elf, server.address, program);
  svm.setAccount(fixtureAccount("usdc_mint"));
  for (const signer of [server, ana, ben]) {
    svm.airdrop(signer.address, lamports(10000000000n));
    setTokenAccount(
      svm,
      await usdcAccountOf(signer.address),
      signer.address,
      signer === server ? 300n * USDC : 100n * USDC,
    );
  }
  const vaultTreasury = input.vaultTreasury;
  setTokenAccount(svm, vaultTreasury, vaultSigner.address, 0n);
  const pool = await sdk.findMysteryPoolAddress(),
    poolUsdc = await sdk.findMysteryPoolUsdcAddress();
  const roomId = raw(55),
    room = await sdk.findRoomAddress(roomId),
    vault = await sdk.findRoomVaultAddress(room);
  const firstSlot = await sdk.findSlotAddress(room, 0),
    secondSlot = await sdk.findSlotAddress(room, 1);
  const common = {
    room,
    vault,
    pool,
    poolUsdc,
    usdcMint,
    server,
    firstSlot,
    secondSlot,
    firstSlotUsdc: await usdcAccountOf(firstSlot),
    secondSlotUsdc: await usdcAccountOf(secondSlot),
  };
  const run = (ix: Instruction) => send(svm, server, [ix]);
  await run(
    sdk.getInitMysteryPoolInstruction({
      ...common,
      admin: server,
      programData: await sdk.findProgramDataAddress(program),
      settings: {
        parties: {
          ...parties,
          server: server.address,
          usdcMint,
          vaultSigner: vaultSigner.address,
          vaultTreasury,
        },
        largestPrice: 50n * USDC,
        paused: false,
      },
    }),
  );
  await run(
    sdk.getFundMysteryPoolInstruction({
      ...common,
      funder: server,
      funderUsdc: await usdcAccountOf(server.address),
      amount: 300n * USDC,
    }),
  );
  const pack = (i: number) => ({ code: answers[i].machine, price: BigInt(answers[i].price) });
  await run(
    sdk.getOpenRoomInstruction({
      ...common,
      roomId,
      player: ana,
      playerUsdc: await usdcAccountOf(ana.address),
      mint: key(12),
      packs: [pack(0), pack(1)],
      entry: 37500000n,
    }),
  );
  await send(svm, server, [
    getSetComputeUnitLimitInstruction({ units: 400000 }),
    sdk.getJoinRoomInstruction({
      ...common,
      player: ben,
      playerUsdc: await usdcAccountOf(ben.address),
      mint: key(13),
    }),
  ]);
  // Keep the captured message layout and sign for this VM's buyer, source and Vault.
  const wire = Buffer.from(input.transaction, "base64");
  const message = wire.subarray(129);
  for (const [old, next] of [
    [input.vaultSigner, vaultSigner.address],
    [input.slot, firstSlot],
    [input.slotUsdc, common.firstSlotUsdc],
  ] as const) {
    const encode = (v: Address) => Buffer.from(getAddressEncoder().encode(v));
    message.set(encode(next), message.indexOf(encode(old)));
  }
  wire.set(await signBytes(vaultSigner.keyPair.privateKey, message), 1);
  await send(
    svm,
    server,
    await sdk.paySlotInstructions({
      ...input,
      server,
      room,
      slot: firstSlot,
      slotUsdc: common.firstSlotUsdc,
      vaultSigner: vaultSigner.address,
      transaction: wire.toString("base64"),
    }),
  );
  function account(address: Address) {
    const a = svm.getAccount(address);
    if (!a.exists) throw new Error("MissingAccount");
    return a.data;
  }
  const locked = sdk.decodeRoom(account(room));
  expect(locked.slots[0].memo).toBe(input.payMemo);
  expect(sdk.decodeMysteryPool(account(pool)).reserved).toBe(75n * USDC);
  const clock = svm.getClock();
  clock.unixTimestamp = locked.orderCutoff + 1n;
  svm.setClock(clock);
  await run(sdk.getUnwindRoomInstruction(common));
  for (const seat of [0, 1] as const) {
    const player = [ana, ben][seat].address,
      playerUsdc = await usdcAccountOf(player);
    await run(sdk.getPayOwedInstruction({ ...common, payer: server, player, playerUsdc, seat }));
    expect(tokenBalance(svm, playerUsdc)).toBe(100n * USDC);
  }
  expect(sdk.decodeMysteryPool(account(pool)).reserved).toBe(0n);
  expect(sdk.decodeRoom(account(room)).state).toBe("Unwound");
  expect(tokenBalance(svm, poolUsdc)).toBe(275n * USDC);
  expect(tokenBalance(svm, vaultTreasury)).toBe(25n * USDC);
});

it.each(["", "12345678901", "1a"])("refuses malformed memo version %s", async (version) => {
  const answer = answers[0];
  const pack = await synthetic({ ...answer, payMemo: answer.payMemo.replace(/:v\d+:/, `:v${version}:`) });
  await expect(sdk.paySlotInstructions(pack)).rejects.toMatchObject({ name: "PackMalformed" });
});
