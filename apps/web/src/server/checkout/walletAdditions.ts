import { isDeepStrictEqual } from "node:util";
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import type { Network } from "@/lib/config";
import { COMPUTE_BUDGET, MAX_PRIORITY_LAMPORTS } from "@/lib/tokenSwap";
import { refusal } from "./refusal";

/**
 * Lighthouse, the guard program wallets append assertions to on mainnet. There it has no upgrade authority, and its
 * assertion instructions only read their accounts: they fail the whole transaction or change nothing.
 */
export const LIGHTHOUSE = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
/** The guard programs trusted on each network: devnet's copy of Lighthouse can still be upgraded, so none there. */
const GUARDS: Record<Network, readonly string[]> = { mainnet: [LIGHTHOUSE], devnet: [] };
/** Lighthouse's instruction tags: 0 and 1 write and close its memory accounts, 2 to 17 are the assertions. */
const ASSERTIONS = { first: 2, last: 17 };
/** The most compute units the chain gives one transaction, and the most it gives one instruction by default. */
const MAX_UNITS = 1_400_000n;
const DEFAULT_UNITS = 200_000n;

const UNIT_LIMIT = 2;
const UNIT_PRICE = 3;
const LOADED_DATA_LIMIT = 4;

/** The wallet signed something other than what it was handed, so a fresh quote would be refused the same way. */
export const walletChanged = (kind: "sale" | "swap") =>
  refusal(
    400,
    "WALLET_CHANGED",
    kind === "sale"
      ? "Your wallet changed this sale before signing it, so Kasor did not send it. Nothing was sold."
      : "Your wallet changed this swap before signing it, so Kasor did not send it. No swap was made.",
  );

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
  const instructions = message.instructions.map(
    (ix): Instruction => ({
      program: keys[ix.programAddressIndex],
      accounts: (ix.accountIndices ?? []).map(account),
      data: Uint8Array.from(ix.data ?? []),
    }),
  );
  return {
    version: message.version,
    blockhash: message.lifetimeToken,
    lookups: message.version === 0 ? (message.addressTableLookups ?? []) : [],
    roles: keys.map((key, i) => [key, role(i)] as const),
    instructions,
    actions: instructions.filter((ix) => !budget(ix)),
  };
}

/** The blockhash a transaction names; undefined when it cannot be read. */
export function blockhashOf(bytes: Uint8Array): string | undefined {
  try {
    return getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(bytes).messageBytes)
      .lifetimeToken;
  } catch {
    return undefined;
  }
}

/**
 * The setting a compute budget instruction makes: the unit limit, the unit price or the loaded data limit. Each only
 * bounds the transaction or prices it; none runs against an account. Undefined for any other instruction.
 */
function budget(ix: Instruction): { tag: number; value: bigint } | undefined {
  if (ix.program !== COMPUTE_BUDGET || ix.accounts.length) return undefined;
  const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
  const [tag] = ix.data;
  if ((tag === UNIT_LIMIT || tag === LOADED_DATA_LIMIT) && ix.data.length === 5)
    return { tag, value: BigInt(view.getUint32(1, true)) };
  if (tag === UNIT_PRICE && ix.data.length === 9) return { tag, value: view.getBigUint64(1, true) };
  return undefined;
}

/**
 * The priority fee a message pays, as the least and the most it can be. With no unit limit set, the chain's default
 * depends on which instructions are built in, so it is counted from none to 200,000 units an instruction.
 */
function priority(instructions: Instruction[]) {
  const set = (tag: number) => instructions.map(budget).find((b) => b?.tag === tag)?.value;
  const limit = set(UNIT_LIMIT);
  const price = set(UNIT_PRICE) ?? 0n;
  const most = DEFAULT_UNITS * BigInt(instructions.length);
  const lamports = (units: bigint) => (units * price + 999_999n) / 1_000_000n;
  return {
    limit,
    least: lamports(limit ?? 0n),
    most: lamports(limit ?? (most < MAX_UNITS ? most : MAX_UNITS)),
  };
}

/** Whether every issued action is in the signed message, unchanged and in order, with anything between them. */
function carries(issued: Instruction[], signed: Instruction[]) {
  let at = 0;
  for (const ix of signed) if (at < issued.length && isDeepStrictEqual(ix, issued[at])) at++;
  return at === issued.length;
}

/**
 * Whether a signed transaction is the issued one with only what a wallet may add: compute budget settings in any place
 * (another unit limit, unit price or loaded data limit), and assertions of a guard trusted on `network` after the
 * issued instructions. Everything else issued must be there unchanged and in order, with the same signers, blockhash
 * and lookup tables, and no account may gain a role. Neither a budget setting nor an assertion acts on an account, so
 * one that lands did exactly what was issued.
 *
 * A refusal says whether the signed transaction is still recognizably this issue (`fromIssue`: same blockhash and fee
 * payer, every issued action carried in order), so the wallet changed it, or another transaction altogether.
 */
export function walletAdditions(
  issuedBytes: Uint8Array,
  signedBytes: Uint8Array,
  network: Network,
): { extraFeeLamports: number } | { refused: string; fromIssue: boolean } {
  let issued: ReturnType<typeof read>;
  let signed: ReturnType<typeof read>;
  try {
    issued = read(issuedBytes);
    signed = read(signedBytes);
  } catch {
    return { refused: "not a readable transaction", fromIssue: false };
  }
  if (!issued || !signed || issued.version !== signed.version)
    return { refused: "another message version", fromIssue: false };
  const fromIssue =
    issued.blockhash === signed.blockhash &&
    signed.roles[0]?.[0] === issued.roles[0]?.[0] &&
    carries(issued.actions, signed.actions);
  const refuse = (refused: string) => ({ refused, fromIssue });
  if (issued.blockhash !== signed.blockhash) return refuse("another blockhash");
  if (!isDeepStrictEqual(issued.lookups, signed.lookups)) return refuse("other loaded accounts");

  const roles = new Map(signed.roles);
  if (roles.size !== signed.roles.length) return refuse("an account is named twice");
  if (signed.roles[0]?.[0] !== issued.roles[0]?.[0]) return refuse("another fee payer");
  for (const [key, role] of issued.roles) {
    if (roles.get(key) !== role) return refuse("an issued account is missing or changed its role");
    roles.delete(key);
  }
  for (const role of roles.values())
    if (role !== "readonly") return refuse("an added account signs or is writable");

  const tags = signed.instructions.flatMap((ix) => budget(ix)?.tag ?? []);
  if (new Set(tags).size !== tags.length) return refuse("a compute budget setting is given twice");
  if (signed.actions.length < issued.actions.length) return refuse("an issued instruction is missing");
  for (const [i, ours] of issued.actions.entries())
    if (!isDeepStrictEqual(ours, signed.actions[i])) return refuse(`issued instruction ${i} changed`);
  const guards = GUARDS[network];
  for (const added of signed.actions.slice(issued.actions.length)) {
    if (!added.program || !guards.includes(added.program))
      return refuse("an added instruction is not a wallet guard's");
    const tag = added.data[0];
    if (tag === undefined || tag < ASSERTIONS.first || tag > ASSERTIONS.last)
      return refuse("an added guard instruction is not an assertion");
  }

  // The issued fee as the least it can be and the signed one as the most, so the extra is never under-counted.
  const [ours, theirs] = [priority(issued.instructions), priority(signed.instructions)];
  // A limit set too low only makes the transaction fail, so a wallet may tighten it to what it simulated.
  if (theirs.limit !== undefined && theirs.limit > MAX_UNITS)
    return refuse("the compute unit limit is above the chain's most");
  const cap = ours.least > BigInt(MAX_PRIORITY_LAMPORTS) ? ours.least : BigInt(MAX_PRIORITY_LAMPORTS);
  if (theirs.most > cap) return refuse("the priority fee is above the most Kasor issues");
  return { extraFeeLamports: Number(theirs.most > ours.least ? theirs.most - ours.least : 0n) };
}
