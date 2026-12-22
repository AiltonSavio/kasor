// Proves a room's assignment from the chain alone: the Allocation account and the transactions that touched it. A
// reader needs no word from Kasor: the request must be the room's own, the result must have come through MagicBlock's
// VRF program for the rooms program, and the Packs follow from one bit of it.
import {
  type Address,
  type GetAccountInfoApi,
  type GetSignaturesForAddressApi,
  type GetTransactionApi,
  getBase58Encoder,
  getBase64Encoder,
  type ReadonlyUint8Array,
  type Rpc,
  type Signature,
} from "@solana/kit";
import {
  ACCEPT_ASSIGNMENT_DISCRIMINATOR,
  type Allocation,
  assignmentsOf,
  bitOf,
  decodeAllocation,
  findAllocationAddress,
  KASOR_ROOMS_PROGRAM_ADDRESS,
  ROOM_KIND_FIXTURE,
  ROOMS_IDENTITY_ADDRESS,
  roomTermsHash,
  VRF_IDENTITY_ADDRESS,
  VRF_PROGRAM_ADDRESS,
  VRF_QUEUE_ADDRESS,
} from "./rooms";

/** One instruction of a transaction that landed, top-level or called by another program. */
export type ProofCall = {
  programAddress: Address;
  accounts: Address[];
  data: ReadonlyUint8Array;
};
export type ProofTransaction = {
  signature: string;
  slot: bigint;
  calls: ProofCall[];
};
export type ProofCheck = {
  name: "roster" | "request" | "result" | "timing" | "assignment";
  ok: boolean;
  detail: string;
};
export type AssignmentProof = {
  /** True only when every check holds. Nothing may call the assignment verified otherwise. */
  verified: boolean;
  /** A made-up roster: it proves the assignment and stands for no paid seat. */
  fixture: boolean;
  checks: ProofCheck[];
  allocation: Allocation;
  address: Address;
  request?: ProofTransaction;
  result?: ProofTransaction;
  /** Each seat with its Pack, once verified. */
  assignments?: ReturnType<typeof assignmentsOf>;
};

const same = (a: ReadonlyUint8Array, b: ReadonlyUint8Array | number[]) =>
  a.length === b.length && a.every((byte, at) => byte === b[at]);
const joined = (...parts: (ReadonlyUint8Array | number[])[]) => parts.flatMap((part) => [...part]);
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255];
const addressBytes = (address: Address) => [...getBase58Encoder().encode(address)];

/** The VRF program's request as the rooms program must have sent it for this room and roster. */
function expectedRequest(address: Address, allocation: Allocation): number[] {
  return joined(
    [10, 0, 0, 0, 0, 0, 0, 0],
    allocation.termsHash,
    addressBytes(KASOR_ROOMS_PROGRAM_ADDRESS),
    u32(ACCEPT_ASSIGNMENT_DISCRIMINATOR.length),
    ACCEPT_ASSIGNMENT_DISCRIMINATOR,
    u32(1),
    addressBytes(address),
    [0, 1],
    u32(64),
    allocation.terms.room,
    allocation.termsHash,
  );
}

export async function checkAssignmentProof(
  address: Address,
  allocation: Allocation,
  transactions: ProofTransaction[],
): Promise<AssignmentProof> {
  const requestData = expectedRequest(address, allocation);
  const requests = transactions.filter((tx) =>
    tx.calls.some(
      (call) =>
        call.programAddress === VRF_PROGRAM_ADDRESS &&
        same(call.data, requestData) &&
        call.accounts[1] === ROOMS_IDENTITY_ADDRESS &&
        call.accounts[2] === VRF_QUEUE_ADDRESS,
    ),
  );
  const resultData = joined(
    ACCEPT_ASSIGNMENT_DISCRIMINATOR,
    allocation.randomness,
    allocation.terms.room,
    allocation.termsHash,
  );
  const accepted = (tx: ProofTransaction) =>
    tx.calls.filter(
      (call) =>
        call.programAddress === KASOR_ROOMS_PROGRAM_ADDRESS &&
        same(call.data.subarray(0, 8), ACCEPT_ASSIGNMENT_DISCRIMINATOR) &&
        call.accounts[1] === address,
    );
  const results = transactions.filter((tx) => accepted(tx).length > 0);
  const [request] = requests;
  const [result] = results;
  const delivery = result ? accepted(result) : [];
  const [call] = delivery;

  const hash = await roomTermsHash(allocation.terms);
  const rosterOk =
    same(hash, allocation.termsHash) &&
    (await findAllocationAddress(allocation.terms.room, allocation.terms.kind)) === address;
  const requestOk = requests.length === 1;
  const resultOk =
    results.length === 1 &&
    delivery.length === 1 &&
    call !== undefined &&
    result !== undefined &&
    call.accounts[0] === VRF_IDENTITY_ADDRESS &&
    same(call.data, resultData);
  const timingOk =
    request !== undefined &&
    result !== undefined &&
    request.slot <= result.slot &&
    allocation.endedAt <= allocation.terms.cutoff;
  const assignmentOk = allocation.state === "assigned" && allocation.bit === bitOf(allocation.randomness);

  const checks: ProofCheck[] = [
    {
      name: "roster",
      ok: rosterOk,
      detail: rosterOk
        ? "The seats, Packs and cutoff on the account hash to the roster the room froze."
        : "The account's roster does not match the hash it froze.",
    },
    {
      name: "request",
      ok: requestOk,
      detail: requestOk
        ? "One request went to MagicBlock's VRF program, carrying this room and roster."
        : `${requests.length} requests to MagicBlock's VRF program carry this room and roster; there must be one.`,
    },
    {
      name: "result",
      ok: resultOk,
      detail: resultOk
        ? "One result came back, called by MagicBlock's VRF program under its identity for the rooms program."
        : "No single result called by MagicBlock's VRF program matches the account.",
    },
    {
      name: "timing",
      ok: timingOk,
      detail: timingOk
        ? "The result landed after the request, and the program took it by the cutoff on its own clock."
        : "The result is not after the request and by the cutoff.",
    },
    {
      name: "assignment",
      ok: assignmentOk,
      detail: assignmentOk
        ? "The bit is the lowest bit of the result's first byte."
        : "The account holds no assignment that follows from a result.",
    },
  ];
  const verified = checks.every((check) => check.ok);
  return {
    verified,
    fixture: allocation.terms.kind === ROOM_KIND_FIXTURE,
    checks,
    allocation,
    address,
    request,
    result,
    assignments: verified ? assignmentsOf(allocation.terms, allocation.bit) : undefined,
  };
}

/** The roster kinds whose verified assignment a purchase may follow. Empty: the pilot has fixtures only. */
const KINDS_THAT_PAY: readonly number[] = [];

/** Whether a purchase may follow this proof. Never for a fixture, an unknown kind or an unverified proof. */
export const purchasesUnlocked = (proof: Pick<AssignmentProof, "verified" | "allocation">): boolean =>
  proof.verified && KINDS_THAT_PAY.includes(proof.allocation.terms.kind);

type RawInstruction = { programIdIndex: number; accounts: readonly number[]; data: string };
const PAGE = 1_000;
const PAGES = 5;

/**
 * Reads a room's Allocation and the transactions that touched it, and checks them: a fixture's, or a paid room's with
 * `ROOM_KIND_FUNDED`. Null when the room is unknown. A room with more than `PAGE * PAGES` later transactions reads as
 * not verified: keep the two signatures where a proof must outlive that.
 */
export async function readAssignmentProof(
  rpc: Rpc<GetAccountInfoApi & GetSignaturesForAddressApi & GetTransactionApi>,
  room: ReadonlyUint8Array,
  kind: number = ROOM_KIND_FIXTURE,
): Promise<AssignmentProof | null> {
  const address = await findAllocationAddress(room, kind);
  const account = (await rpc.getAccountInfo(address, { encoding: "base64", commitment: "confirmed" }).send())
    .value;
  if (!account || account.owner !== KASOR_ROOMS_PROGRAM_ADDRESS) return null;
  const allocation = decodeAllocation(getBase64Encoder().encode(account.data[0]));
  const transactions: ProofTransaction[] = [];
  let before: Signature | undefined;
  for (let page = 0; allocation.state === "assigned" && page < PAGES; page++) {
    const signatures = await rpc
      .getSignaturesForAddress(address, { limit: PAGE, commitment: "confirmed", before })
      .send();
    for (const { signature, err } of signatures) {
      if (err !== null) continue;
      const tx = await rpc
        .getTransaction(signature, {
          encoding: "json",
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        })
        .send();
      if (!tx || tx.meta?.err) continue;
      const keys = [
        ...tx.transaction.message.accountKeys,
        ...(tx.meta?.loadedAddresses?.writable ?? []),
        ...(tx.meta?.loadedAddresses?.readonly ?? []),
      ];
      const call = (ix: RawInstruction): ProofCall[] => {
        const programAddress = keys[ix.programIdIndex];
        const accounts = ix.accounts.map((at) => keys[at]);
        if (!programAddress || !accounts.every((key) => key !== undefined)) return [];
        return [{ programAddress, accounts, data: getBase58Encoder().encode(ix.data) }];
      };
      transactions.push({
        signature,
        slot: tx.slot,
        calls: [
          ...tx.transaction.message.instructions.flatMap(call),
          ...(tx.meta?.innerInstructions ?? []).flatMap((group) => group.instructions.flatMap(call)),
        ],
      });
    }
    before = signatures.at(-1)?.signature;
    if (signatures.length < PAGE) break;
  }
  return checkAssignmentProof(address, allocation, transactions);
}
