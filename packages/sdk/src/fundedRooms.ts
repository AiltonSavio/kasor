// Funded rooms: Mystery Pack Rooms (ADR 0026) and Pack Battles (ADR 0030). Amounts are USDC base units and times are Unix seconds.
import {
  type AccountMeta,
  AccountRole,
  type Address,
  address,
  fixCodecSize,
  getAddressCodec,
  getBase64Encoder,
  getBytesCodec,
  getCompiledTransactionMessageDecoder,
  getI64Codec,
  getProgramDerivedAddress,
  getPublicKeyFromAddress,
  getStructCodec,
  getTransactionDecoder,
  getTupleCodec,
  getU8Codec,
  getU16Codec,
  getU64Codec,
  type Instruction,
  type ReadonlyUint8Array,
  type TransactionSigner,
  verifySignature,
} from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import { findPnftMetadataAddress, TOKEN_METADATA_PROGRAM_ADDRESS } from "./cardMetadata";
import { cardStandardOf } from "./cardStandard";
import {
  ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
  BUBBLEGUM_PROGRAM_ADDRESS,
  type CompressedCard,
  NOOP_PROGRAM_ADDRESS,
} from "./compressed";
import { treeAccounts, withProof } from "./compressedAccounts";
import { MPL_CORE_PROGRAM_ADDRESS } from "./coreAsset";
import { getCompressedLeafEncoder } from "./generated";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  findPnftEditionAddress,
  findPnftTokenAddress,
  findTokenRecordAddress,
} from "./pnft";
import {
  findAllocationAddress,
  KASOR_ROOMS_PROGRAM_ADDRESS as programAddress,
  ROOMS_IDENTITY_ADDRESS,
  type RoomPack,
  VRF_PROGRAM_ADDRESS,
  VRF_QUEUE_ADDRESS,
} from "./rooms";
import { bytes32, codeText, packCode, packCodec, seatCodec } from "./roomWire";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
} from "./tokenAccount";

/** The Vault's buyback policy, which names the key that signs prices. The rooms program takes no other. */
export const BUYBACK_POLICY_ADDRESS = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
export const ROOM_KIND_FUNDED = 1;
export type SlotIndex = 0 | 1;
const key = getAddressCodec(),
  u8 = getU8Codec(),
  u64 = getU64Codec(),
  time = getI64Codec();
function fail(name: string): never {
  throw Object.assign(new Error(name), { name });
}
function id(room: ReadonlyUint8Array) {
  if (room.length !== 32) fail("InvalidRoomId");
  return room;
}
async function pda(seed: string, ...rest: ReadonlyUint8Array[]) {
  return (await getProgramDerivedAddress({ programAddress, seeds: [seed, ...rest] }))[0];
}
export const findMysteryPoolAddress = () => pda("mystery-pool");
export const findMysteryPoolUsdcAddress = () => pda("mystery-usdc");
export const findRoomAddress = (roomId: ReadonlyUint8Array) => pda("room", id(roomId));
export const findRoomVaultAddress = (room: Address) => pda("room-usdc", key.encode(room));
export const findSlotAddress = (room: Address, index: SlotIndex) =>
  pda("slot", key.encode(room), u8.encode(index));
export const findSlotUsdcAddress = async (slot: Address, mint: Address) =>
  (await findAssociatedTokenPda({ owner: slot, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint }))[0];
export const findFundedAllocationAddress = (roomId: ReadonlyUint8Array) =>
  findAllocationAddress(id(roomId), ROOM_KIND_FUNDED);

const parties = getStructCodec([
  ["server", key],
  ["usdcMint", key],
  ["vaultSigner", key],
  ["vaultTreasury", key],
  ["collection", key],
  ["treasury", key],
]);
const settings = getStructCodec([
  ["parties", parties],
  ["largestPrice", u64],
  ["paused", u8],
]);
const poolCodec = getStructCodec([
  ["bump", u8],
  ["admin", key],
  ["settings", settings],
  ["reserved", u64],
]);
const slotCodec = getStructCodec([
  ["state", u8],
  ["paidAt", time],
  ["limit", time],
  ["memoLen", u8],
  ["memo", fixCodecSize(getBytesCodec(), 122)],
  ["standard", u8],
  ["card", key],
]);
const roomCodec = getStructCodec([
  ["bump", u8],
  ["state", u8],
  ["ruleVersion", getU16Codec()],
  ["room", bytes32],
  ["seats", getTupleCodec([seatCodec, seatCodec])],
  ["packs", getTupleCodec([packCodec, packCodec])],
  ["entry", u64],
  ["parties", parties],
  ["openedAt", time],
  ["joinCutoff", time],
  ["lockedAt", time],
  ["orderCutoff", time],
  ["requestCutoff", time],
  ["reserveLeft", u64],
  ["owed", getTupleCodec([u64, u64])],
  ["slots", getTupleCodec([slotCodec, slotCodec])],
  ["mode", u8],
  ["values", getTupleCodec([u64, u64])],
  ["reserved", fixCodecSize(getBytesCodec(), 47)],
]);
const roomStates = ["Open", "Closed", "Locked", "Requested", "Unwound", "Battle"] as const;
const roomModes = ["mystery", "battle"] as const;
const slotStates = ["Unpaid", "Paid", "Delivered", "Compensated", "GivenUp", "Released", "Held"] as const;
export type FundedRoomState = (typeof roomStates)[number];
export type SlotState = (typeof slotStates)[number];
/** A Battle's Slot has its Card's standard only once the Card was read there: a value names the Card alone. */
const cardWasRead = (state: SlotState) => state === "Held" || state === "Delivered" || state === "Released";

function body(data: ReadonlyUint8Array, tag: number[], size: number, name: string) {
  if (data.length !== size + 8 || tag.some((v, i) => v !== data[i])) fail(name);
  return data.subarray(8);
}
export function decodeMysteryPool(data: ReadonlyUint8Array) {
  const raw = poolCodec.decode(body(data, POOL_TAG, poolCodec.fixedSize, "InvalidMysteryPool"));
  if (raw.settings.paused > 1) fail("InvalidMysteryPool");
  return { ...raw, settings: { ...raw.settings, paused: Boolean(raw.settings.paused) } };
}
export type MysteryPool = ReturnType<typeof decodeMysteryPool>;
export type MysteryPoolSettings = MysteryPool["settings"];
function readSlot(raw: ReturnType<typeof slotCodec.decode>, battle: boolean) {
  const { memoLen, memo, ...rest } = raw;
  const state = slotStates[raw.state];
  const standard = cardStandardOf(raw.standard);
  if (!state || !standard || memoLen > memo.length) fail("InvalidSlot");
  return {
    ...rest,
    state,
    standard: battle && !cardWasRead(state) ? undefined : standard,
    memo: new TextDecoder().decode(memo.subarray(0, memoLen)),
  };
}
export type FundedSlot = ReturnType<typeof readSlot>;
export function decodeRoom(data: ReadonlyUint8Array) {
  const raw = roomCodec.decode(body(data, ROOM_TAG, roomCodec.fixedSize, "InvalidRoom"));
  const state = roomStates[raw.state];
  const mode = roomModes[raw.mode];
  if (!state || !mode) fail("InvalidRoom");
  const battle = mode === "battle";
  const pack = ({ code, price }: (typeof raw.packs)[number]) => ({ code: codeText(code), price });
  return {
    ...raw,
    state,
    mode,
    packs: [pack(raw.packs[0]), pack(raw.packs[1])] as [RoomPack, RoomPack],
    slots: [readSlot(raw.slots[0], battle), readSlot(raw.slots[1], battle)] as [FundedSlot, FundedSlot],
  };
}
export type FundedRoom = ReturnType<typeof decodeRoom>;

const read = (address: Address) => ({ address, role: AccountRole.READONLY });
const write = (address: Address) => ({ address, role: AccountRole.WRITABLE });
const sign = (signer: TransactionSigner) => ({
  address: signer.address,
  signer,
  role: AccountRole.READONLY_SIGNER,
});
const payer = (signer: TransactionSigner) => ({ ...sign(signer), role: AccountRole.WRITABLE_SIGNER });
const system = read(address("11111111111111111111111111111111"));
const token = read(TOKEN_PROGRAM_ADDRESS),
  associated = read(ASSOCIATED_TOKEN_PROGRAM_ADDRESS);
const instructions = read(address("Sysvar1nstructions1111111111111111111111111"));
const hashes = read(address("SysvarS1otHashes111111111111111111111111111"));
function bytes(...parts: ReadonlyUint8Array[]) {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}
function instruction(
  name: keyof typeof tags,
  accounts: AccountMeta[],
  ...args: ReadonlyUint8Array[]
): Instruction {
  return { programAddress, accounts, data: bytes(Uint8Array.from(tags[name]), ...args) };
}
const encodeSettings = (value: MysteryPoolSettings) =>
  settings.encode({ ...value, paused: Number(value.paused) });
const encodePack = (pack: RoomPack) => packCodec.encode({ ...pack, code: packCode(pack.code) });

// First eight bytes of Anchor's SHA-256 discriminators.
const ROOM_TAG = [156, 199, 67, 27, 222, 23, 185, 94];
const POOL_TAG = [123, 219, 214, 245, 249, 59, 88, 44];
const tags = {
  init_pool: [116, 233, 199, 204, 115, 159, 171, 36],
  set_pool: [119, 30, 14, 180, 115, 225, 167, 238],
  fund_pool: [36, 57, 233, 176, 181, 20, 87, 159],
  withdraw_pool: [190, 43, 148, 248, 68, 5, 215, 136],
  open_room: [228, 251, 218, 86, 195, 221, 138, 159],
  open_battle: [191, 110, 251, 191, 76, 22, 225, 67],
  join_battle: [126, 0, 69, 130, 127, 145, 54, 100],
  record_value: [216, 101, 103, 198, 176, 38, 208, 156],
  leave_room: [249, 42, 239, 128, 192, 20, 114, 156],
  expire_room: [240, 207, 240, 221, 204, 253, 218, 25],
  join_room: [95, 232, 188, 81, 124, 130, 78, 139],
  pay_slot: [11, 46, 62, 200, 86, 225, 4, 32],
  request_room_assignment: [248, 153, 160, 17, 53, 5, 128, 202],
  unwind_room: [216, 104, 219, 234, 17, 76, 87, 116],
  pay_owed: [41, 7, 158, 16, 63, 81, 12, 82],
  deliver_pnft: [198, 40, 58, 29, 80, 108, 219, 25],
  hold_pnft: [67, 32, 2, 109, 240, 157, 80, 33],
  send_pnft: [106, 221, 52, 198, 234, 41, 134, 116],
  swap_back_pnft: [135, 120, 156, 210, 146, 125, 24, 149],
  release_pnft: [133, 193, 18, 74, 133, 153, 235, 68],
  deliver_legacy: [118, 50, 115, 253, 211, 28, 250, 16],
  hold_legacy: [173, 104, 148, 227, 35, 63, 129, 84],
  send_legacy: [216, 22, 178, 76, 79, 3, 244, 3],
  swap_back_legacy: [162, 23, 200, 11, 42, 14, 120, 232],
  release_legacy: [120, 229, 95, 7, 59, 113, 197, 72],
  deliver_compressed: [151, 125, 135, 188, 98, 145, 35, 226],
  swap_back_compressed: [98, 81, 146, 201, 48, 151, 58, 219],
  release_compressed: [56, 212, 110, 176, 119, 171, 101, 157],
  deliver_core: [229, 41, 25, 140, 190, 232, 71, 100],
  compensate: [27, 75, 62, 233, 36, 91, 225, 117],
  swap_back_core: [74, 218, 188, 136, 78, 27, 133, 231],
  give_up: [75, 156, 82, 213, 222, 13, 161, 6],
  release_core: [215, 204, 145, 149, 207, 217, 93, 108],
  sweep_slot: [242, 113, 43, 207, 4, 22, 130, 184],
  sweep_room: [80, 72, 142, 205, 154, 11, 170, 28],
};
type Pool = { pool: Address; poolUsdc: Address; usdcMint: Address };
type Vault = { room: Address; vault: Address; usdcMint: Address };
type PlayerFunds = Vault & { player: TransactionSigner; playerUsdc: Address };
type Refund = Vault & { payer: TransactionSigner; player: Address; playerUsdc: Address };
type Slots = { firstSlot: Address; firstSlotUsdc: Address; secondSlot: Address; secondSlotUsdc: Address };
const both = (a: Slots) => [
  read(a.firstSlot),
  write(a.firstSlotUsdc),
  read(a.secondSlot),
  write(a.secondSlotUsdc),
];
const refund = (a: Refund) => [
  read(a.player),
  write(a.playerUsdc),
  read(a.usdcMint),
  token,
  associated,
  system,
];

export function getInitMysteryPoolInstruction(a: {
  admin: TransactionSigner;
  programData: Address;
  pool: Address;
  poolUsdc: Address;
  settings: MysteryPoolSettings;
}) {
  return instruction(
    "init_pool",
    [
      payer(a.admin),
      read(programAddress),
      read(a.programData),
      write(a.pool),
      read(a.settings.parties.usdcMint),
      write(a.poolUsdc),
      token,
      system,
    ],
    encodeSettings(a.settings),
  );
}
export function getSetMysteryPoolInstruction(a: {
  admin: TransactionSigner;
  pool: Address;
  settings: MysteryPoolSettings;
  newAdmin: Address;
}) {
  return instruction(
    "set_pool",
    [sign(a.admin), write(a.pool)],
    encodeSettings(a.settings),
    key.encode(a.newAdmin),
  );
}
export function getFundMysteryPoolInstruction(
  a: Pool & { funder: TransactionSigner; funderUsdc: Address; amount: bigint },
) {
  return instruction(
    "fund_pool",
    [sign(a.funder), read(a.pool), write(a.poolUsdc), write(a.funderUsdc), read(a.usdcMint), token],
    u64.encode(a.amount),
  );
}
export function getWithdrawMysteryPoolInstruction(
  a: Pool & { admin: TransactionSigner; destination: Address; amount: bigint },
) {
  return instruction(
    "withdraw_pool",
    [sign(a.admin), read(a.pool), write(a.poolUsdc), write(a.destination), read(a.usdcMint), token],
    u64.encode(a.amount),
  );
}
type Opening = PlayerFunds & {
  server: TransactionSigner;
  pool: Address;
  roomId: ReadonlyUint8Array;
  mint: Address;
};
const opening = (a: Opening) => [
  sign(a.player),
  payer(a.server),
  read(a.pool),
  write(a.room),
  write(a.vault),
  write(a.playerUsdc),
  read(a.usdcMint),
  token,
  system,
];
export function getOpenRoomInstruction(a: Opening & { packs: readonly [RoomPack, RoomPack]; entry: bigint }) {
  return instruction(
    "open_room",
    opening(a),
    id(a.roomId),
    encodePack(a.packs[0]),
    encodePack(a.packs[1]),
    u64.encode(a.entry),
    key.encode(a.mint),
  );
}
/** Both Seats buy this one Pack, and each Entry is its price. */
export function getOpenBattleInstruction(a: Opening & { pack: RoomPack }) {
  return instruction("open_battle", opening(a), id(a.roomId), encodePack(a.pack), key.encode(a.mint));
}
export function getLeaveRoomInstruction(a: PlayerFunds) {
  return instruction("leave_room", [
    sign(a.player),
    write(a.room),
    write(a.vault),
    write(a.playerUsdc),
    read(a.usdcMint),
    token,
  ]);
}
export function getExpireFundedRoomInstruction(a: Refund) {
  return instruction("expire_room", [payer(a.payer), write(a.room), write(a.vault), ...refund(a)]);
}
type Joining = PlayerFunds & Pool & Slots & { server: TransactionSigner; mint: Address };
const joining = (a: Joining) => [
  sign(a.player),
  payer(a.server),
  write(a.pool),
  write(a.poolUsdc),
  write(a.room),
  write(a.vault),
  write(a.playerUsdc),
  ...both(a),
  read(a.usdcMint),
  token,
  associated,
  system,
];
export const getJoinRoomInstruction = (a: Joining) =>
  instruction("join_room", joining(a), key.encode(a.mint));
export const getJoinBattleInstruction = (a: Joining) =>
  instruction("join_battle", joining(a), key.encode(a.mint));
/**
 * Writes the Vault's signed price for the Card a Battle's Slot gave. The Vault's Ed25519 instruction must be in the same
 * transaction, at `ed25519Index`. Anyone may send it, and the program itself writes the memo the price was signed with.
 */
export function getRecordValueInstruction(a: {
  room: Address;
  index: SlotIndex;
  card: Address;
  /** The wallet the price was signed for: whoever held the Card then. */
  holder: Address;
  destination: Address;
  price: bigint;
  expiresAt: bigint;
  quoteId: bigint;
  ed25519Index: number;
}) {
  return instruction(
    "record_value",
    [write(a.room), read(BUYBACK_POLICY_ADDRESS), instructions],
    u8.encode(a.index),
    key.encode(a.card),
    key.encode(a.holder),
    key.encode(a.destination),
    u64.encode(a.price),
    time.encode(a.expiresAt),
    u64.encode(a.quoteId),
    getU16Codec().encode(a.ed25519Index),
  );
}
type SlotFunds = { room: Address; index: SlotIndex; slot: Address; slotUsdc: Address; usdcMint: Address };
type Payment = SlotFunds & { server: TransactionSigner; vaultTreasury: Address };
export function getPaySlotInstruction(a: Payment) {
  return instruction(
    "pay_slot",
    [
      sign(a.server),
      write(a.room),
      read(a.slot),
      write(a.slotUsdc),
      write(a.vaultTreasury),
      read(a.usdcMint),
      token,
      instructions,
    ],
    u8.encode(a.index),
  );
}
export function getRequestRoomAssignmentInstruction(a: {
  payer: TransactionSigner;
  room: Address;
  allocation: Address;
}) {
  return instruction("request_room_assignment", [
    payer(a.payer),
    write(a.room),
    write(a.allocation),
    read(ROOMS_IDENTITY_ADDRESS),
    write(VRF_QUEUE_ADDRESS),
    read(VRF_PROGRAM_ADDRESS),
    hashes,
    system,
  ]);
}
export function getUnwindRoomInstruction(a: Pool & Slots & { room: Address; allocation?: Address }) {
  return instruction("unwind_room", [
    write(a.room),
    read(a.allocation ?? programAddress),
    read(a.pool),
    write(a.poolUsdc),
    ...both(a),
    read(a.usdcMint),
    token,
  ]);
}
export function getPayOwedInstruction(a: Refund & { pool: Address; seat: SlotIndex }) {
  return instruction(
    "pay_owed",
    [payer(a.payer), write(a.room), write(a.vault), write(a.pool), ...refund(a)],
    u8.encode(a.seat),
  );
}
/** A Mystery Pack Room's steps are refused without its Allocation. A Battle has none: leave it out. */
type Assigned = { room: Address; allocation?: Address; index: SlotIndex };
const result = (a: Assigned) => read(a.allocation ?? programAddress);
export function getCompensateInstruction(a: Assigned) {
  return instruction("compensate", [write(a.room), result(a)], u8.encode(a.index));
}
export function getGiveUpInstruction(a: Assigned & { assignee: TransactionSigner }) {
  return instruction("give_up", [sign(a.assignee), write(a.room), result(a)], u8.encode(a.index));
}
type Ledger = Vault & Pool & { caller: TransactionSigner; slot: Address; index: SlotIndex };
type Swap = Assigned & { callerUsdc: Address };
type Recipient = { recipient: Address };
function ledger(a: Ledger, allocation?: Address, callerUsdc?: Address) {
  return [
    payer(a.caller),
    write(a.room),
    read(allocation ?? programAddress),
    read(a.slot),
    write(a.vault),
    write(a.pool),
    write(a.poolUsdc),
    callerUsdc ? write(callerUsdc) : read(programAddress),
    read(a.usdcMint),
    token,
  ];
}
type Core = Ledger &
  Recipient & {
    card: Address;
    /** The Card's current collection on release. */
    collection: Address;
  };
function handover(a: Core, allocation?: Address, callerUsdc?: Address) {
  return [
    ...ledger(a, allocation, callerUsdc),
    write(a.card),
    read(a.collection),
    read(a.recipient),
    read(MPL_CORE_PROGRAM_ADDRESS),
    system,
  ];
}
export function getDeliverCoreInstruction(a: Core & Assigned) {
  return instruction("deliver_core", handover(a, a.allocation), u8.encode(a.index));
}
export function getSwapBackCoreInstruction(a: Core & Swap) {
  return instruction("swap_back_core", handover(a, a.allocation, a.callerUsdc), u8.encode(a.index));
}
export function getReleaseCoreInstruction(a: Core) {
  return instruction("release_core", handover(a), u8.encode(a.index));
}

type Legacy = Ledger & { card: Address };
type Pnft = Legacy & { ruleSet: Address | null };

async function tokenAccounts(a: Legacy, recipient?: Address, ruleSet?: Address | null) {
  const { card, slot } = a;
  const [metadata, edition, source] = await Promise.all([
    findPnftMetadataAddress(card),
    findPnftEditionAddress(card),
    findPnftTokenAddress(slot, card),
  ]);
  const accounts = [read(card), write(metadata), read(edition), write(source)];
  if (ruleSet !== undefined)
    accounts.push(write(await findTokenRecordAddress(card, source)), read(ruleSet ?? programAddress));
  if (!recipient) return accounts;
  const destination = await findPnftTokenAddress(recipient, card);
  accounts.push(read(recipient), write(destination));
  if (ruleSet !== undefined) accounts.push(write(await findTokenRecordAddress(card, destination)));
  accounts.push(associated, system, instructions, read(TOKEN_METADATA_PROGRAM_ADDRESS));
  if (ruleSet !== undefined) accounts.push(read(AUTH_RULES_PROGRAM_ADDRESS));
  return accounts;
}
export async function getDeliverPnftInstruction(a: Pnft & Recipient & Assigned) {
  return instruction(
    "deliver_pnft",
    [...ledger(a, a.allocation), ...(await tokenAccounts(a, a.recipient, a.ruleSet))],
    u8.encode(a.index),
  );
}
export async function getHoldPnftInstruction(a: Pnft & Assigned) {
  return instruction(
    "hold_pnft",
    [...ledger(a, a.allocation), ...(await tokenAccounts(a, undefined, a.ruleSet))],
    u8.encode(a.index),
  );
}
export async function getSendPnftInstruction(a: Pnft & Recipient & Assigned) {
  return instruction(
    "send_pnft",
    [...ledger(a, a.allocation), ...(await tokenAccounts(a, a.recipient, a.ruleSet))],
    u8.encode(a.index),
  );
}
export async function getSwapBackPnftInstruction(a: Pnft & Recipient & Swap) {
  return instruction(
    "swap_back_pnft",
    [...ledger(a, a.allocation, a.callerUsdc), ...(await tokenAccounts(a, a.recipient, a.ruleSet))],
    u8.encode(a.index),
  );
}
export async function getReleasePnftInstruction(a: Pnft & Recipient) {
  return instruction(
    "release_pnft",
    [...ledger(a), ...(await tokenAccounts(a, a.recipient, a.ruleSet))],
    u8.encode(a.index),
  );
}
export async function getDeliverLegacyInstruction(a: Legacy & Recipient & Assigned) {
  return instruction(
    "deliver_legacy",
    [...ledger(a, a.allocation), ...(await tokenAccounts(a, a.recipient))],
    u8.encode(a.index),
  );
}
export async function getHoldLegacyInstruction(a: Legacy & Assigned) {
  return instruction(
    "hold_legacy",
    [...ledger(a, a.allocation), ...(await tokenAccounts(a))],
    u8.encode(a.index),
  );
}
export async function getSendLegacyInstruction(a: Legacy & Recipient & Assigned) {
  return instruction(
    "send_legacy",
    [...ledger(a, a.allocation), ...(await tokenAccounts(a, a.recipient))],
    u8.encode(a.index),
  );
}
export async function getSwapBackLegacyInstruction(a: Legacy & Recipient & Swap) {
  return instruction(
    "swap_back_legacy",
    [...ledger(a, a.allocation, a.callerUsdc), ...(await tokenAccounts(a, a.recipient))],
    u8.encode(a.index),
  );
}
export async function getReleaseLegacyInstruction(a: Legacy & Recipient) {
  return instruction(
    "release_legacy",
    [...ledger(a), ...(await tokenAccounts(a, a.recipient))],
    u8.encode(a.index),
  );
}

type Compressed = Ledger & Recipient & { card: CompressedCard };
async function compressedHandover(
  name: "deliver_compressed" | "swap_back_compressed" | "release_compressed",
  a: Compressed,
  allocation?: Address,
  callerUsdc?: Address,
) {
  const { card } = a;
  const { treeConfig, merkleTree, collection } = await treeAccounts(card);
  return withProof(
    instruction(
      name,
      [
        ...ledger(a, allocation, callerUsdc),
        read(a.recipient),
        read(card.delegate),
        write(treeConfig),
        write(merkleTree),
        read(collection),
        system,
        read(BUBBLEGUM_PROGRAM_ADDRESS),
        read(ACCOUNT_COMPRESSION_PROGRAM_ADDRESS),
        read(NOOP_PROGRAM_ADDRESS),
      ],
      u8.encode(a.index),
      getCompressedLeafEncoder().encode(card.leaf),
    ),
    card,
  );
}
export async function getDeliverCompressedInstruction(a: Compressed & Assigned) {
  return compressedHandover("deliver_compressed", a, a.allocation);
}
export async function getSwapBackCompressedInstruction(a: Compressed & Swap) {
  return compressedHandover("swap_back_compressed", a, a.allocation, a.callerUsdc);
}
export async function getReleaseCompressedInstruction(a: Compressed) {
  return compressedHandover("release_compressed", a);
}
export function getSweepSlotInstruction(a: SlotFunds & { poolUsdc: Address }) {
  return instruction(
    "sweep_slot",
    [read(a.room), read(a.slot), write(a.slotUsdc), write(a.poolUsdc), read(a.usdcMint), token],
    u8.encode(a.index),
  );
}
export function getSweepRoomInstruction(a: Vault & { poolUsdc: Address }) {
  return instruction("sweep_room", [
    read(a.room),
    write(a.vault),
    write(a.poolUsdc),
    read(a.usdcMint),
    token,
  ]);
}

const budget = "ComputeBudget111111111111111111111111111111";
const memoProgram = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const memoPattern = /^cc-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}:open:v[0-9]{1,10}:c[a-f0-9]{64}$/;
function decodePayment(transaction: string) {
  try {
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(transaction));
    const [message, end] = getCompiledTransactionMessageDecoder().read(tx.messageBytes, 0);
    if (end !== tx.messageBytes.length) fail("PackMalformed");
    return { tx, message };
  } catch {
    fail("PackMalformed");
  }
}
/** The server is the only transaction signer. The Vault signed the embedded legacy message. */
export async function paySlotInstructions(
  a: Payment & { vaultSigner: Address; price: bigint; transaction: string; payMemo: string },
): Promise<Instruction[]> {
  const { tx, message } = decodePayment(a.transaction);
  if (message.version !== "legacy") fail("PackMalformed");
  const { header, staticAccounts: keys, instructions: ix } = message;
  const [limit, memo, transfer, price] = ix;
  if (
    header.numSignerAccounts !== 2 ||
    header.numReadonlySignerAccounts !== 1 ||
    ix.length !== 4 ||
    keys[limit.programAddressIndex] !== budget ||
    limit.data?.length !== 5 ||
    limit.data[0] !== 2 ||
    keys[price.programAddressIndex] !== budget ||
    price.data?.length !== 9 ||
    price.data[0] !== 3 ||
    keys[memo.programAddressIndex] !== memoProgram ||
    !memo.data ||
    [limit, memo, price].some((i) => i.accountIndices?.length) ||
    keys[transfer.programAddressIndex] !== TOKEN_PROGRAM_ADDRESS ||
    transfer.data?.length !== 10 ||
    transfer.data[0] !== 12 ||
    transfer.data[9] !== 6
  )
    fail("PackMalformed");
  const accounts = (transfer.accountIndices ?? []).map((i) => keys[i]);
  if (
    keys.length < 2 ||
    (accounts.length !== 4 && accounts.length !== 5) ||
    accounts.some((v) => v === undefined) ||
    accounts.slice(3).some((v) => v !== keys[1]) ||
    !memoPattern.test(new TextDecoder("utf-8", { ignoreBOM: true }).decode(memo.data))
  )
    fail("PackMalformed");
  const slot = await findSlotAddress(a.room, a.index);
  if (keys[1] !== slot || a.slot !== slot) fail("PackNotForSlot");
  if (accounts[1] !== a.usdcMint) fail("WrongMint");
  const source = await findSlotUsdcAddress(slot, a.usdcMint);
  if (accounts[0] !== source || a.slotUsdc !== source) fail("PackNotForSlot");
  if (accounts[2] !== a.vaultTreasury) fail("PackNotForVault");
  if (u64.decode(transfer.data, 1) !== a.price) fail("PackPriceMismatch");
  if (memo.data.length !== a.payMemo.length || memo.data.some((v, i) => v !== a.payMemo.charCodeAt(i)))
    fail("MemoMismatch");
  const signature = tx.signatures[a.vaultSigner];
  if (
    keys[0] !== a.vaultSigner ||
    !signature ||
    !(await verifySignature(await getPublicKeyFromAddress(a.vaultSigner), signature, tx.messageBytes))
  )
    fail("PackNotSignedByVault");
  const offsets = [1, 48, 65535, 16, 65535, 112, tx.messageBytes.length, 65535].map((n) =>
    getU16Codec().encode(n),
  );
  return [
    getSetComputeUnitLimitInstruction({ units: 400000 }),
    {
      programAddress: address("Ed25519SigVerify111111111111111111111111111"),
      data: bytes(...offsets, key.encode(a.vaultSigner), signature, tx.messageBytes),
    },
    { programAddress: memoProgram, data: memo.data },
    getPaySlotInstruction(a),
  ];
}
