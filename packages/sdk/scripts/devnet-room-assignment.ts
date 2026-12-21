// Proves one Mystery Pack Room assignment on devnet with a fixture roster: freezes two made-up seats and two Packs,
// asks MagicBlock's VRF program once, waits for its result and checks the proof from the chain.
//   PAYER_KEY=payer.json pnpm --filter @kasor/sdk devnet-room-assignment            a new room
//   pnpm --filter @kasor/sdk devnet-room-assignment <room hex>                      reads a room again; sends nothing
// PACKS=<code>:<usdc>,<code>:<usdc> and MINTS=<mint>,<mint> change the roster; RECORD=<file> saves what was checked.
import { writeFileSync } from "node:fs";
import { address, generateKeyPairSigner, type ReadonlyUint8Array } from "@solana/kit";
import {
  type AssignmentProof,
  findAllocationAddress,
  getFreezeRosterInstruction,
  getRequestAssignmentInstruction,
  KASOR_ROOMS_PROGRAM_ADDRESS,
  ROOM_KIND_FIXTURE,
  ROOM_RULE_VERSION,
  type RoomTerms,
  readAssignmentProof,
  roomTermsHash,
  VRF_IDENTITY_ADDRESS,
  VRF_PROGRAM_ADDRESS,
  VRF_QUEUE_ADDRESS,
} from "../src";
import { rpc, send, signerFrom } from "./devnet";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WAIT_SECS = 600n;
const hex = (bytes: ReadonlyUint8Array) => Buffer.from(bytes).toString("hex");
const usdc = (units: bigint) => (Number(units) / 1e6).toFixed(2);
const link = (kind: "tx" | "address", id: string) =>
  `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
const json = (value: unknown) =>
  JSON.stringify(
    value,
    (_, v) => (typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? hex(v) : v),
    2,
  );

async function newRoom(): Promise<ReadonlyUint8Array> {
  const payer = await signerFrom(process.env.PAYER_KEY);
  const [first, second] = (process.env.PACKS ?? "eionepiece_25:25,eionepiece_50:50")
    .split(",")
    .map((pack) => {
      const [code = "", price = ""] = pack.split(":");
      return { code, price: BigInt(Math.round(Number(price) * 1e6)) };
    });
  const [firstMint = BONK, secondMint = firstMint] = (process.env.MINTS ?? BONK).split(",");
  if (!first || !second) throw new Error("PACKS names two Packs");
  if ((first.price + second.price) % 2n) throw new Error("the two prices must split into two equal entries");
  const players = [await generateKeyPairSigner(), await generateKeyPairSigner()] as const;
  const slot = await rpc.getSlot({ commitment: "confirmed" }).send();
  const now = await rpc.getBlockTime(slot).send();
  if (now === null) throw new Error(`devnet gave no time for slot ${slot}; run it again`);
  const terms: RoomTerms = {
    kind: ROOM_KIND_FIXTURE,
    ruleVersion: ROOM_RULE_VERSION,
    room: crypto.getRandomValues(new Uint8Array(32)),
    seats: [
      { player: players[0].address, mint: address(firstMint) },
      { player: players[1].address, mint: address(secondMint) },
    ],
    packs: [first, second],
    entry: (first.price + second.price) / 2n,
    cutoff: BigInt(now) + WAIT_SECS,
  };
  const termsHash = await roomTermsHash(terms);
  console.log(`Room ${hex(terms.room)} (fixture roster: made-up seats, no payment)`);
  const frozen = await send(payer, [await getFreezeRosterInstruction(payer, terms)]);
  console.log(`Freeze:  ${link("tx", frozen.signature)} (${frozen.computeUnits} compute units)`);
  const requested = await send(payer, [await getRequestAssignmentInstruction(payer, terms.room, termsHash)]);
  console.log(`Request: ${link("tx", requested.signature)} (${requested.computeUnits} compute units)`);
  return terms.room;
}

function print(proof: AssignmentProof) {
  const { allocation } = proof;
  console.log(`\nAllocation ${link("address", proof.address)}`);
  console.log(`Roster: ${proof.fixture ? "FIXTURE (test seats; unlocks no purchase)" : "funded"}`);
  console.log(
    `State: ${allocation.state}; cutoff ${new Date(Number(allocation.terms.cutoff) * 1000).toISOString()}`,
  );
  console.log(`Roster hash: ${hex(allocation.termsHash)}`);
  console.log(`Rooms program ${KASOR_ROOMS_PROGRAM_ADDRESS}`);
  console.log(
    `VRF program ${VRF_PROGRAM_ADDRESS}, queue ${VRF_QUEUE_ADDRESS}, its identity here ${VRF_IDENTITY_ADDRESS}`,
  );
  if (proof.request)
    console.log(`Request: ${link("tx", proof.request.signature)} (slot ${proof.request.slot})`);
  if (proof.result) console.log(`Result:  ${link("tx", proof.result.signature)} (slot ${proof.result.slot})`);
  for (const check of proof.checks)
    console.log(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
  if (!proof.assignments) {
    console.log("\nNOT VERIFIED: no assignment may be claimed for this room.");
    return;
  }
  console.log(`\nResult ${hex(allocation.randomness)} -> bit ${allocation.bit}`);
  proof.assignments.forEach((seat, at) => {
    console.log(
      `Seat ${at + 1} ${seat.player} (community ${seat.mint}) paid ${usdc(allocation.terms.entry)} and gets ${seat.code} ($${usdc(seat.price)})`,
    );
  });
  console.log("VERIFIED");
}

// The public devnet RPC refuses a burst of reads: wait and read again.
async function read(room: ReadonlyUint8Array) {
  for (let tries = 0; ; tries++) {
    try {
      return await readAssignmentProof(rpc, room);
    } catch (error) {
      if (tries === 5 || !String(error).includes("429")) throw error;
      await new Promise((r) => setTimeout(r, 3_000 * (tries + 1)));
    }
  }
}

const given = process.argv[2];
const room = given ? new Uint8Array(Buffer.from(given, "hex")) : await newRoom();
let proof = await read(room);
for (let waited = 0; !given && proof?.allocation.state === "requested" && waited < 120; waited += 2) {
  await new Promise((r) => setTimeout(r, 2_000));
  proof = await read(room);
}
if (!proof) throw new Error(`no Allocation at ${await findAllocationAddress(room)}`);
print(proof);
if (process.env.RECORD) {
  const { allocation, request, result } = proof;
  writeFileSync(
    process.env.RECORD,
    `${json({ address: proof.address, allocation, transactions: [request, result] })}\n`,
  );
}
process.exit(proof.verified ? 0 : 1);
