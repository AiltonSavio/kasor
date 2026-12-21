import { readFileSync } from "node:fs";
import { type Address, address, getBase64Encoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  type Allocation,
  assignmentsOf,
  bitOf,
  checkAssignmentProof,
  decodeAllocation,
  encodeRoomTerms,
  findAllocationAddress,
  type ProofTransaction,
  packOfSeat,
  purchasesUnlocked,
  type RoomTerms,
  roomTermsHash,
  VRF_PROGRAM_ADDRESS,
} from "../src";
import { type CaseObject, readCases } from "./cases";

const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

function termsOf(given: CaseObject): RoomTerms {
  const t = given.terms as CaseObject;
  const seats = t.seats as CaseObject[];
  const packs = t.packs as CaseObject[];
  const seat = (at: number) => ({
    player: address(seats[at]?.player as string),
    mint: address(seats[at]?.mint as string),
  });
  const pack = (at: number) => ({ code: packs[at]?.code as string, price: packs[at]?.price as bigint });
  return {
    kind: Number(t.kind),
    ruleVersion: Number(t.ruleVersion),
    room: bytes(t.room as string),
    seats: [seat(0), seat(1)],
    packs: [pack(0), pack(1)],
    entry: t.entry as bigint,
    cutoff: t.cutoff as bigint,
  };
}

const cases = readCases("assignment", "kasor_rooms");
const roster = termsOf((cases[0] as (typeof cases)[number]).given);

describe("the roster hash and the bit rule agree with the rooms program on every shared case", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
    const bit = bitOf(bytes(c.given.randomness as string));
    expect(hex(await roomTermsHash(termsOf(c.given)))).toBe(c.expect.termsHash);
    expect(BigInt(bit)).toBe(c.expect.bit);
    expect([packOfSeat(bit, 0), packOfSeat(bit, 1)].map(BigInt)).toEqual(c.expect.packOfSeat);
  });
});

describe("a Pack's code", () => {
  it.each(["", "a".repeat(33), "one piece", "onepiece\u0000x", "pokémon"])("%j is refused", (code) => {
    expect(() => encodeRoomTerms({ ...roster, packs: [{ code, price: 1n }, roster.packs[1]] })).toThrow(
      "visible ASCII",
    );
  });
});

type Recorded = {
  address: Address;
  account: string;
  transactions: {
    signature: string;
    slot: number;
    calls: { programAddress: Address; accounts: Address[]; data: string }[];
  }[];
};
const recorded = JSON.parse(
  readFileSync(new URL("./fixtures/room-assignment.json", import.meta.url), "utf8"),
) as Recorded;
const account = () => new Uint8Array(getBase64Encoder().encode(recorded.account));
const history = (): ProofTransaction[] =>
  recorded.transactions.map((tx) => ({
    signature: tx.signature,
    slot: BigInt(tx.slot),
    calls: tx.calls.map((call) => ({ ...call, accounts: [...call.accounts], data: bytes(call.data) })),
  }));
const failing = async (allocation: Allocation, transactions: ProofTransaction[]) => {
  const proof = await checkAssignmentProof(recorded.address, allocation, transactions);
  expect(proof.verified).toBe(false);
  expect(proof.assignments).toBeUndefined();
  expect(purchasesUnlocked(proof)).toBe(false);
  return proof.checks.filter((check) => !check.ok).map((check) => check.name);
};

describe("the proof of a real devnet assignment", () => {
  it("reads the account the program wrote and finds it at the room's fixture address", async () => {
    const allocation = decodeAllocation(account());
    expect(allocation.state).toBe("assigned");
    expect(allocation.terms.packs).toEqual([
      { code: "eionepiece_25", price: 25_000_000n },
      { code: "eionepiece_50", price: 50_000_000n },
    ]);
    expect(allocation.terms.entry).toBe(37_500_000n);
    expect(await findAllocationAddress(allocation.terms.room)).toBe(recorded.address);
    expect(await findAllocationAddress(allocation.terms.room, 1)).not.toBe(recorded.address);
  });

  it("verifies, names each seat's Pack and reads the same again", async () => {
    const proof = await checkAssignmentProof(recorded.address, decodeAllocation(account()), history());
    expect(proof.checks.filter((check) => !check.ok)).toEqual([]);
    expect(proof.verified).toBe(true);
    expect(proof.fixture).toBe(true);
    expect(proof.allocation.bit).toBe(1);
    expect(proof.assignments?.map((seat) => seat.code)).toEqual(["eionepiece_50", "eionepiece_25"]);
    expect(proof.request?.signature).toBe(recorded.transactions[0]?.signature);
    expect(proof.result?.signature).toBe(recorded.transactions[1]?.signature);
    const again = await checkAssignmentProof(recorded.address, decodeAllocation(account()), history());
    expect(again.assignments).toEqual(proof.assignments);
  });

  it("gives the other bit the other Pack each, with no Pack handed out twice", () => {
    const { terms } = decodeAllocation(account());
    expect(assignmentsOf(terms, 1).map((seat) => seat.code)).toEqual(["eionepiece_50", "eionepiece_25"]);
    expect(assignmentsOf(terms, 0).map((seat) => seat.player)).toEqual(
      assignmentsOf(terms, 1).map((seat) => seat.player),
    );
  });

  it("unlocks no purchase: the roster is a fixture, and an unknown kind unlocks none either", async () => {
    const proof = await checkAssignmentProof(recorded.address, decodeAllocation(account()), history());
    expect(purchasesUnlocked(proof)).toBe(false);
    const unknown = { ...proof.allocation, terms: { ...proof.allocation.terms, kind: 255 } };
    expect(purchasesUnlocked({ verified: true, allocation: unknown })).toBe(false);
  });

  it("is not verified without the result's transaction", async () => {
    expect(await failing(decodeAllocation(account()), history().slice(0, 1))).toEqual(["result", "timing"]);
  });

  it("is not verified without the request's transaction", async () => {
    expect(await failing(decodeAllocation(account()), history().slice(1))).toEqual(["request", "timing"]);
  });

  it("is not verified when the account's roster is not the one that was frozen", async () => {
    const allocation = decodeAllocation(account());
    const [first, second] = allocation.terms.seats;
    const swapped = {
      ...allocation,
      terms: { ...allocation.terms, seats: [second, first] as typeof allocation.terms.seats },
    };
    expect(await failing(swapped, history())).toEqual(["roster"]);
  });

  it("is not verified when the account's result is not the one delivered", async () => {
    const allocation = decodeAllocation(account());
    const randomness = new Uint8Array(allocation.randomness);
    randomness[0] = (randomness[0] ?? 0) ^ 1;
    expect(await failing({ ...allocation, randomness }, history())).toEqual(["result", "assignment"]);
  });

  it("is not verified on a result made out for another room", async () => {
    const transactions = history();
    const delivery = transactions[1]?.calls.at(-1);
    if (!delivery) throw new Error("the fixture's result has no delivery");
    const data = new Uint8Array(delivery.data);
    data[40] = (data[40] ?? 0) ^ 1;
    delivery.data = data;
    expect(await failing(decodeAllocation(account()), transactions)).toEqual(["result"]);
  });

  it("is not verified on a delivery that does not carry the VRF program's identity", async () => {
    const transactions = history();
    const delivery = transactions[1]?.calls.at(-1);
    if (!delivery) throw new Error("the fixture's result has no delivery");
    delivery.accounts[0] = VRF_PROGRAM_ADDRESS;
    expect(await failing(decodeAllocation(account()), transactions)).toEqual(["result"]);
  });

  it("is not verified when two requests carry the room", async () => {
    const [request, result] = history();
    if (!request || !result) throw new Error("the fixture holds two transactions");
    expect(
      await failing(decodeAllocation(account()), [request, { ...request, signature: "again" }, result]),
    ).toEqual(["request"]);
  });

  it("is not verified while the room only waits for its result", async () => {
    const allocation = { ...decodeAllocation(account()), state: "requested" as const };
    expect(await failing(allocation, history())).toEqual(["assignment"]);
  });
});
