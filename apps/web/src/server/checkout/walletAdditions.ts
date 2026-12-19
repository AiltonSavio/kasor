import { isDeepStrictEqual } from "node:util";
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { COMPUTE_BUDGET, MAX_PRIORITY_LAMPORTS } from "@/lib/tokenSwap";

/**
 * Lighthouse, the guard program wallets append assertions to on mainnet. It has no upgrade authority, and its
 * assertion instructions only read their accounts: they fail the whole transaction or change nothing.
 */
export const LIGHTHOUSE = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
/** Lighthouse's instruction tags: 0 and 1 write and close its memory accounts, 2 to 17 are the assertions. */
const ASSERTIONS = { first: 2, last: 17 };
/** The most compute units the chain gives one transaction. */
const MAX_UNITS = 1_400_000n;

const UNIT_LIMIT = 2;
const UNIT_PRICE = 3;

type Instruction = { program: string | undefined; accounts: string[]; data: Uint8Array };

function read(bytes: Uint8Array) {
  const message = getCompiledTransactionMessageDecoder().decode(
    getTransactionDecoder().decode(bytes).messageBytes,
  );
  if (message.version === 1) return undefined;
  const keys = message.staticAccounts;
  const { numSignerAccounts, numReadonlySignerAccounts, numReadonlyNonSignerAccounts } = message.header;
  const role = (i: number) =>
    i < numSignerAccounts
      ? i < numSignerAccounts - numReadonlySignerAccounts
        ? "writable signer"
        : "signer"
      : i < keys.length - numReadonlyNonSignerAccounts
        ? "writable"
        : "readonly";
  // Both messages must name the same lookups, so an account loaded from a table is its place among them.
  const account = (i: number) => (i < keys.length ? `${keys[i]} ${role(i)}` : `loaded ${i - keys.length}`);
  return {
    version: message.version,
    blockhash: message.lifetimeToken,
    lookups: message.version === 0 ? (message.addressTableLookups ?? []) : [],
    roles: keys.map((key, i) => [key, role(i)] as const),
    instructions: message.instructions.map(
      (ix): Instruction => ({
        program: keys[ix.programAddressIndex],
        accounts: (ix.accountIndices ?? []).map(account),
        data: Uint8Array.from(ix.data ?? []),
      }),
    ),
  };
}

/** The unit limit or unit price a compute budget instruction sets; undefined for any other instruction. */
function budget(ix: Instruction): { tag: number; value: bigint } | undefined {
  if (ix.program !== COMPUTE_BUDGET || ix.accounts.length) return undefined;
  const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
  if (ix.data[0] === UNIT_LIMIT && ix.data.length === 5)
    return { tag: UNIT_LIMIT, value: BigInt(view.getUint32(1, true)) };
  if (ix.data[0] === UNIT_PRICE && ix.data.length === 9)
    return { tag: UNIT_PRICE, value: view.getBigUint64(1, true) };
  return undefined;
}

function priority(instructions: Instruction[]) {
  const set = (tag: number) => instructions.map(budget).find((b) => b?.tag === tag)?.value;
  const limit = set(UNIT_LIMIT);
  return { limit, lamports: ((limit ?? MAX_UNITS) * (set(UNIT_PRICE) ?? 0n) + 999_999n) / 1_000_000n };
}

/**
 * Whether a signed transaction is the issued one with only what a wallet may add: another compute unit limit, another
 * unit price, and Lighthouse assertions after the issued instructions. Everything issued must be there unchanged and
 * in order, with the same signers, blockhash and lookup tables, and no account may gain a role. An assertion can only
 * make the whole transaction fail, so one that lands did exactly what was issued.
 */
export function walletAdditions(
  issuedBytes: Uint8Array,
  signedBytes: Uint8Array,
): { extraFeeLamports: number } | { refused: string } {
  let issued: ReturnType<typeof read>;
  let signed: ReturnType<typeof read>;
  try {
    issued = read(issuedBytes);
    signed = read(signedBytes);
  } catch {
    return { refused: "not a readable transaction" };
  }
  if (!issued || !signed || issued.version !== signed.version) return { refused: "another message version" };
  if (issued.blockhash !== signed.blockhash) return { refused: "another blockhash" };
  if (!isDeepStrictEqual(issued.lookups, signed.lookups)) return { refused: "other loaded accounts" };

  const roles = new Map(signed.roles);
  if (roles.size !== signed.roles.length) return { refused: "an account is named twice" };
  if (signed.roles[0]?.[0] !== issued.roles[0]?.[0]) return { refused: "another fee payer" };
  for (const [key, role] of issued.roles) {
    if (roles.get(key) !== role) return { refused: "an issued account is missing or changed its role" };
    roles.delete(key);
  }
  for (const role of roles.values())
    if (role !== "readonly") return { refused: "an added account signs or is writable" };

  if (signed.instructions.length < issued.instructions.length)
    return { refused: "an issued instruction is missing" };
  for (const [i, ours] of issued.instructions.entries()) {
    const theirs = signed.instructions[i];
    const set = budget(ours);
    if (set ? budget(theirs)?.tag !== set.tag : !isDeepStrictEqual(ours, theirs))
      return { refused: `issued instruction ${i} changed` };
  }
  for (const added of signed.instructions.slice(issued.instructions.length)) {
    if (added.program !== LIGHTHOUSE) return { refused: "an added instruction is not a wallet guard's" };
    const tag = added.data[0];
    if (tag === undefined || tag < ASSERTIONS.first || tag > ASSERTIONS.last)
      return { refused: "an added guard instruction is not an assertion" };
  }

  const [ours, theirs] = [priority(issued.instructions), priority(signed.instructions)];
  // A limit set too low only makes the transaction fail, so a wallet may tighten it to what it simulated.
  if (theirs.limit !== undefined && theirs.limit > MAX_UNITS)
    return { refused: "the compute unit limit is above the chain's most" };
  const cap = ours.lamports > BigInt(MAX_PRIORITY_LAMPORTS) ? ours.lamports : BigInt(MAX_PRIORITY_LAMPORTS);
  if (theirs.lamports > cap) return { refused: "the priority fee is above the most Kasor issues" };
  return { extraFeeLamports: Number(theirs.lamports > ours.lamports ? theirs.lamports - ours.lamports : 0n) };
}
