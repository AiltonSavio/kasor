import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { COMPUTE_BUDGET } from "@/lib/tokenSwap";

const KNOWN_PROGRAMS = new Set<string>([
  COMPUTE_BUDGET,
  "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  "Ed25519SigVerify111111111111111111111111111",
  "AddressLookupTab1e1111111111111111111111111",
]);

function budget(bytes: ArrayLike<number>) {
  const data = Buffer.from(bytes);
  const tag = data[0];
  if (tag === 3 && data.length === 9)
    return { kind: "unitPriceMicroLamports", value: data.readBigUInt64LE(1).toString() };
  const kind = { 1: "heapBytes", 2: "unitLimit", 4: "loadedAccountsDataSizeBytes" }[tag];
  if (kind && data.length === 5) return { kind, value: data.readUInt32LE(1) };
  return { kind: "unknown" };
}

function describe(bytes: Uint8Array) {
  const message = getCompiledTransactionMessageDecoder().decode(
    getTransactionDecoder().decode(bytes).messageBytes,
  );
  const keys = message.staticAccounts;
  const tables = message.version === 0 ? (message.addressTableLookups ?? []) : [];
  const instructions =
    message.version === 1
      ? message.instructionHeaders.map((header, i) => ({
          programAddressIndex: header.programAccountIndex,
          accountIndices: message.instructionPayloads[i].instructionAccountIndices,
          data: message.instructionPayloads[i].instructionData,
        }))
      : message.instructions;
  return {
    keys,
    tables,
    blockhash: message.lifetimeToken,
    nonBudget: instructions.filter((ix) => keys[ix.programAddressIndex] !== COMPUTE_BUDGET),
    data: instructions.map((ix) => Buffer.from(ix.data ?? []).toString("hex")),
    summary: {
      version: message.version,
      header: message.header,
      staticKeys: keys.length,
      tableCount: tables.length,
      tables: tables.map((t) => ({ writable: t.writableIndexes.length, readonly: t.readonlyIndexes.length })),
      instructions: instructions.map((ix) => {
        const program = keys[ix.programAddressIndex] ?? null;
        return {
          program,
          accounts: ix.accountIndices?.length ?? 0,
          dataLength: ix.data?.length ?? 0,
          ...(program === COMPUTE_BUDGET && { budget: budget(ix.data ?? []) }),
        };
      }),
    },
  };
}

/** Diagnostic correlation only. A wallet can add a budget program key and renumber account indexes. */
export function saleTrace(bytes: Uint8Array) {
  try {
    const { keys, blockhash, nonBudget, summary } = describe(bytes);
    const signers = keys.slice(0, summary.header.numSignerAccounts);
    const actions = nonBudget.map((ix) => [keys[ix.programAddressIndex], Array.from(ix.data ?? [])]);
    return createHash("sha256")
      .update(JSON.stringify([blockhash, signers, actions]))
      .digest("hex");
  } catch {
    return undefined;
  }
}

type Summary = ReturnType<typeof describe>["summary"];

/**
 * Programs outside the known list stay unnamed, except in instructions past the end of a session's own issue: what
 * a wallet appended there is what explains the refusal, so its program and data are recorded.
 */
function signedSummary(summary: Summary, issued?: Summary, appended: string[] = []) {
  const trusted = new Set(issued?.instructions.map((ix) => ix.program));
  const issuedCount = issued?.instructions.length ?? summary.instructions.length;
  return {
    ...summary,
    instructions: summary.instructions.map((ix, i) => {
      const named = ix.program && (KNOWN_PROGRAMS.has(ix.program) || trusted.has(ix.program));
      const data = appended[i - issuedCount];
      return data === undefined ? { ...ix, program: named ? ix.program : "other" } : { ...ix, dataHex: data };
    }),
  };
}

function difference(offer: string | undefined, bytes: Uint8Array, guessed: boolean) {
  // An issue matched by guesswork may not be the one signed, so only a refusal of a known issue names what was appended.
  if (!offer && !guessed) return { unavailable: "missing-offer" };
  try {
    const b = describe(bytes);
    if (!offer) return { unavailable: "missing-offer", signed: signedSummary(b.summary) };
    const a = describe(new Uint8Array(Buffer.from(offer, "base64")));
    const longer = a.keys.length >= b.keys.length ? a.keys : b.keys;
    const index = longer.findIndex((_, i) => a.keys[i] !== b.keys[i]);
    return {
      issued: a.summary,
      signed: signedSummary(b.summary, a.summary, guessed ? [] : b.data.slice(a.summary.instructions.length)),
      keysEqual: index === -1,
      firstKeyDifference: index === -1 ? null : index,
      blockhashEqual: a.blockhash === b.blockhash,
      lookupsEqual: isDeepStrictEqual(a.tables, b.tables),
      nonBudgetInstructionsEqual: isDeepStrictEqual(a.nonBudget, b.nonBudget),
    };
  } catch {
    // Decoder errors can contain the submitted bytes. Keep the original refusal.
    return { unavailable: "decode-failed" };
  }
}

export function logMessageMismatch(
  code: string,
  source: string | { issuedMessageHash?: string; submittedMessageHash: string },
  offer: string | undefined,
  bytes: Uint8Array,
  refused?: string,
) {
  console.warn(
    JSON.stringify({
      level: "warn",
      msg: "checkout-message-mismatch",
      code,
      ...(typeof source === "string" ? { session: source } : source),
      ...(refused && { refused }),
      // The proxy names its issue with the rule's refusal only when the rule matched it; otherwise by guesswork.
      ...difference(offer, bytes, typeof source !== "string" && !refused),
    }),
  );
}
