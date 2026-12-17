import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { COMPUTE_BUDGET } from "@/lib/tokenSwap";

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

function difference(offer: string | undefined, bytes: Uint8Array) {
  try {
    const b = describe(bytes);
    if (!offer) return { unavailable: "missing-offer", signed: b.summary };
    const a = describe(new Uint8Array(Buffer.from(offer, "base64")));
    const longer = a.keys.length >= b.keys.length ? a.keys : b.keys;
    const index = longer.findIndex((_, i) => a.keys[i] !== b.keys[i]);
    return {
      issued: a.summary,
      signed: b.summary,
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
) {
  console.warn(
    JSON.stringify({
      level: "warn",
      msg: "checkout-message-mismatch",
      code,
      ...(typeof source === "string" ? { session: source } : source),
      ...difference(offer, bytes),
    }),
  );
}
