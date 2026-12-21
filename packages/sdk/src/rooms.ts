// The devnet pilot program behind Mystery Pack Rooms (`programs/kasor_rooms`): a room's frozen roster, the one
// MagicBlock VRF result that assigns its two Packs, and the checks that prove an assignment from the chain alone.
import {
  AccountRole,
  type AccountSignerMeta,
  type Address,
  address,
  fixCodecSize,
  getAddressCodec,
  getBytesCodec,
  getI64Codec,
  getProgramDerivedAddress,
  getStructCodec,
  getU8Codec,
  getU16Codec,
  getU64Codec,
  type Instruction,
  type ReadonlyUint8Array,
  type TransactionSigner,
} from "@solana/kit";

export const KASOR_ROOMS_PROGRAM_ADDRESS = address("82mt8coDzaqcRqL4QuM9tTYZUaDSo2bY7dqFmjm2m1HM");
export const VRF_PROGRAM_ADDRESS = address("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
/** MagicBlock's base-layer queue, the same address on devnet and mainnet. */
export const VRF_QUEUE_ADDRESS = address("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
/** The rooms program's signing address on a request. */
export const ROOMS_IDENTITY_ADDRESS = address("HGZLBfevrPTD8wo4VAk5svqWaToUpqXkTGkkir6tdQME");
/** The VRF program's signing address towards the rooms program: only the VRF program can sign as it. */
export const VRF_IDENTITY_ADDRESS = address("2JkfdFpBS79XPvvdrXQ6kqQp8dbzyxhh8DfM5owZtJa5");
const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const SLOT_HASHES = address("SysvarS1otHashes111111111111111111111111111");

/** A roster made up for a test. It proves the assignment and never stands for paid seats. */
export const ROOM_KIND_FIXTURE = 0;
export const ROOM_RULE_VERSION = 1;
export const ROOM_STATES = ["frozen", "requested", "assigned", "expired"] as const;
export type RoomState = (typeof ROOM_STATES)[number];

export type RoomSeat = { player: Address; mint: Address };
export type RoomPack = { code: string; price: bigint };
export type RoomTerms = {
  kind: number;
  ruleVersion: number;
  room: ReadonlyUint8Array;
  seats: [RoomSeat, RoomSeat];
  packs: [RoomPack, RoomPack];
  /** What each seat pays, in USDC base units. */
  entry: bigint;
  /** The last second a result is accepted. */
  cutoff: bigint;
};
export type Allocation = {
  state: RoomState;
  terms: RoomTerms;
  termsHash: ReadonlyUint8Array;
  frozenBy: Address;
  frozenAt: bigint;
  requestedAt: bigint;
  randomness: ReadonlyUint8Array;
  bit: number;
  endedAt: bigint;
};

const bytes32 = fixCodecSize(getBytesCodec(), 32);
const seatCodec = getStructCodec([
  ["player", getAddressCodec()],
  ["mint", getAddressCodec()],
]);
const packCodec = getStructCodec([
  ["code", bytes32],
  ["price", getU64Codec()],
]);
const termsCodec = getStructCodec([
  ["kind", getU8Codec()],
  ["ruleVersion", getU16Codec()],
  ["room", bytes32],
  ["firstSeat", seatCodec],
  ["secondSeat", seatCodec],
  ["firstPack", packCodec],
  ["secondPack", packCodec],
  ["entry", getU64Codec()],
  ["cutoff", getI64Codec()],
]);
const allocationCodec = getStructCodec([
  ["discriminator", fixCodecSize(getBytesCodec(), 8)],
  ["bump", getU8Codec()],
  ["state", getU8Codec()],
  ["terms", termsCodec],
  ["termsHash", bytes32],
  ["frozenBy", getAddressCodec()],
  ["frozenAt", getI64Codec()],
  ["requestedAt", getI64Codec()],
  ["randomness", bytes32],
  ["bit", getU8Codec()],
  ["endedAt", getI64Codec()],
]);

// sha256("account:Allocation") and sha256("global:<instruction>"), first eight bytes: Anchor's discriminators.
const ALLOCATION_DISCRIMINATOR = [147, 154, 3, 177, 155, 25, 131, 176];
const FREEZE_ROSTER = [120, 152, 72, 221, 93, 82, 169, 128];
const REQUEST_ASSIGNMENT = [79, 25, 220, 254, 61, 122, 130, 96];
export const ACCEPT_ASSIGNMENT_DISCRIMINATOR = [162, 209, 28, 223, 46, 96, 89, 222];
const EXPIRE = [243, 83, 205, 58, 57, 201, 247, 146];
const TERMS_DOMAIN = new TextEncoder().encode("kasor-rooms:terms:1");

// A Pack's code is written one way only: visible ASCII first, then zeros to the end (the program's rule).
const CODE = /^[\x21-\x7e]{1,32}$/;
const packCode = (code: string): Uint8Array => {
  if (!CODE.test(code)) throw new Error(`a Pack's code is 1 to 32 visible ASCII characters: ${code}`);
  const padded = new Uint8Array(32);
  padded.set(new TextEncoder().encode(code));
  return padded;
};
const codeText = (code: ReadonlyUint8Array): string => {
  const end = code.indexOf(0);
  const text = new TextDecoder().decode(code.subarray(0, end < 0 ? 32 : end));
  if (!CODE.test(text) || code.subarray(text.length).some((byte) => byte !== 0)) {
    throw new Error("a Pack's code on the account is not written the one way the program allows");
  }
  return text;
};

export function encodeRoomTerms({ seats, packs, ...terms }: RoomTerms): Uint8Array {
  const wire = (pack: RoomPack) => ({ code: packCode(pack.code), price: pack.price });
  return new Uint8Array(
    termsCodec.encode({
      ...terms,
      firstSeat: seats[0],
      secondSeat: seats[1],
      firstPack: wire(packs[0]),
      secondPack: wire(packs[1]),
    }),
  );
}

/** The hash a room freezes: the VRF request carries it as its seed and the result hands it back. */
export async function roomTermsHash(terms: RoomTerms): Promise<Uint8Array> {
  const encoded = encodeRoomTerms(terms);
  const message = new Uint8Array(TERMS_DOMAIN.length + encoded.length);
  message.set(TERMS_DOMAIN);
  message.set(encoded, TERMS_DOMAIN.length);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", message));
}

/** The one bit a result contributes. */
export const bitOf = (randomness: ReadonlyUint8Array): 0 | 1 => ((randomness[0] ?? 0) & 1) as 0 | 1;

/** Which Pack a seat receives: zero gives the first Pack to the first seat, one reverses the pair. */
export const packOfSeat = (bit: number, seat: 0 | 1): 0 | 1 => ((seat ^ bit) & 1) as 0 | 1;

/** Each seat with the Pack the bit assigns it, in seat order. */
export function assignmentsOf(terms: RoomTerms, bit: number): [RoomSeat & RoomPack, RoomSeat & RoomPack] {
  const of = (seat: 0 | 1) => ({ ...terms.seats[seat], ...terms.packs[packOfSeat(bit, seat)] });
  return [of(0), of(1)];
}

/** An Allocation's address: its roster's kind and its room, so a fixture never holds another kind's address. */
export async function findAllocationAddress(
  room: ReadonlyUint8Array,
  kind: number = ROOM_KIND_FIXTURE,
  programAddress: Address = KASOR_ROOMS_PROGRAM_ADDRESS,
): Promise<Address> {
  const [allocation] = await getProgramDerivedAddress({
    programAddress,
    seeds: ["allocation", new Uint8Array([kind]), room],
  });
  return allocation;
}

export function decodeAllocation(data: ReadonlyUint8Array): Allocation {
  const raw = allocationCodec.decode(data);
  const state = ROOM_STATES[raw.state];
  if (!ALLOCATION_DISCRIMINATOR.every((byte, at) => raw.discriminator[at] === byte) || !state) {
    throw new Error("not an Allocation account");
  }
  const { firstSeat, secondSeat, firstPack, secondPack, ...terms } = raw.terms;
  const read = (pack: typeof firstPack) => ({ code: codeText(pack.code), price: pack.price });
  return {
    state,
    terms: { ...terms, seats: [firstSeat, secondSeat], packs: [read(firstPack), read(secondPack)] },
    termsHash: raw.termsHash,
    frozenBy: raw.frozenBy,
    frozenAt: raw.frozenAt,
    requestedAt: raw.requestedAt,
    randomness: raw.randomness,
    bit: raw.bit,
    endedAt: raw.endedAt,
  };
}

const data = (discriminator: number[], ...rest: ReadonlyUint8Array[]): Uint8Array => {
  const out = new Uint8Array(rest.reduce((length, part) => length + part.length, discriminator.length));
  out.set(discriminator);
  let at = discriminator.length;
  for (const part of rest) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const payerMeta = (payer: TransactionSigner): AccountSignerMeta => ({
  address: payer.address,
  role: AccountRole.WRITABLE_SIGNER,
  signer: payer,
});

export async function getFreezeRosterInstruction(
  payer: TransactionSigner,
  terms: RoomTerms,
): Promise<Instruction> {
  return {
    programAddress: KASOR_ROOMS_PROGRAM_ADDRESS,
    accounts: [
      payerMeta(payer),
      { address: await findAllocationAddress(terms.room, terms.kind), role: AccountRole.WRITABLE },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
    ],
    data: data(FREEZE_ROSTER, encodeRoomTerms(terms)),
  };
}

/** Asks for the room's one result. `termsHash` is the roster the caller saw; another roster is refused. */
export async function getRequestAssignmentInstruction(
  payer: TransactionSigner,
  room: ReadonlyUint8Array,
  termsHash: ReadonlyUint8Array,
): Promise<Instruction> {
  return {
    programAddress: KASOR_ROOMS_PROGRAM_ADDRESS,
    accounts: [
      payerMeta(payer),
      { address: await findAllocationAddress(room), role: AccountRole.WRITABLE },
      { address: ROOMS_IDENTITY_ADDRESS, role: AccountRole.READONLY },
      { address: VRF_QUEUE_ADDRESS, role: AccountRole.WRITABLE },
      { address: VRF_PROGRAM_ADDRESS, role: AccountRole.READONLY },
      { address: SLOT_HASHES, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
    ],
    data: data(REQUEST_ASSIGNMENT, termsHash),
  };
}

/** Ends a room whose cutoff passed with no accepted result. */
export async function getExpireRoomInstruction(room: ReadonlyUint8Array): Promise<Instruction> {
  return {
    programAddress: KASOR_ROOMS_PROGRAM_ADDRESS,
    accounts: [{ address: await findAllocationAddress(room), role: AccountRole.WRITABLE }],
    data: data(EXPIRE),
  };
}
