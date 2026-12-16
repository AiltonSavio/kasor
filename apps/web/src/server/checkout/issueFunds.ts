import { ASSOCIATED_TOKEN_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstruction,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { getTokenSize } from "@solana-program/token";
import { parseLookupTable } from "@/lib/lookupTable";
import { refusal } from "./refusal";

export type SolCheck = (
  wallet: string,
  bytes: Uint8Array,
  fee: number,
) => Promise<{ balance: number; need: number }>;
export const shortSol = (solNeedLamports: number) => ({
  ...refusal(
    409,
    "NOT_ENOUGH_SOL",
    `You need ${solNeedLamports} lamports for the network fee and account creation.`,
  ),
  solNeedLamports,
});
export const solUnavailable = refusal(
  503,
  "BALANCE_UNAVAILABLE",
  "Could not check the SOL in your wallet. Try again.",
);
export type SolInputs = { bytes: Uint8Array; fee: number };

export class SolCheckFailed extends Error {
  constructor(
    readonly inputs: SolInputs,
    readonly need?: number,
  ) {
    super(need === undefined ? solUnavailable.error : shortSol(need).error);
  }
}

type Rpc = <T>(method: string, params: unknown[]) => Promise<T>;
const confirmed = { commitment: "confirmed" };
const unavailable = () => new Error("Account rent unavailable");
type Account = { lamports: number; data: [string, string] };

// Token extensions change account size. Ask the mint's token program for the size with ImmutableOwner,
// the same GetAccountDataSize instruction the associated token program uses when creating the account.
async function accountSize(rpc: Rpc, wallet: string, mint: Address, program: Address) {
  if (program === TOKEN_PROGRAM_ADDRESS) return getTokenSize();
  if (program !== "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb") throw unavailable();
  const tx = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(address(wallet), m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: "11111111111111111111111111111111" as Blockhash, lastValidBlockHeight: 0n },
        m,
      ),
    (m) =>
      appendTransactionMessageInstruction(
        {
          programAddress: program,
          accounts: [{ address: mint, role: AccountRole.READONLY }],
          data: Uint8Array.of(21, 7, 0),
        },
        m,
      ),
    (m) => compileTransaction(m),
  );
  const { value } = await rpc<{
    value: { err: unknown; returnData?: { programId: string; data: [string, string] } };
  }>("simulateTransaction", [
    Buffer.from(getTransactionEncoder().encode(tx)).toString("base64"),
    { ...confirmed, encoding: "base64", replaceRecentBlockhash: true, sigVerify: false },
  ]);
  if (value.err || value.returnData?.programId !== program) throw unavailable();
  const size = Number(Buffer.from(value.returnData.data[0], "base64").readBigUInt64LE());
  if (!Number.isSafeInteger(size) || size < getTokenSize()) throw unavailable();
  return size;
}

export function solCheck(rpc: Rpc): SolCheck {
  const read = async (keys: Address[]) => {
    if (!keys.length) return [];
    const { value } = await rpc<{ value: (Account | null)[] }>("getMultipleAccounts", [
      keys,
      { ...confirmed, encoding: "base64" },
    ]);
    if (value.length !== keys.length) throw unavailable();
    return value;
  };
  return async (wallet, bytes, fee) => {
    const msg = getCompiledTransactionMessageDecoder().decode(
      getTransactionDecoder().decode(bytes).messageBytes,
    );
    const keys = [...msg.staticAccounts];
    if (keys[0] !== wallet) throw unavailable();
    const instructions =
      msg.version === 1
        ? msg.instructionHeaders.map((header, index) => ({
            programAddressIndex: header.programAccountIndex,
            accountIndices: msg.instructionPayloads[index].instructionAccountIndices,
            data: msg.instructionPayloads[index].instructionData,
          }))
        : msg.instructions;
    const creates = instructions.filter(
      (ix) =>
        keys[ix.programAddressIndex] === ASSOCIATED_TOKEN_PROGRAM_ADDRESS &&
        ix.accountIndices?.[0] === 0 &&
        (ix.data?.[0] ?? 0) <= 1,
    );
    const lookups = msg.version === 0 ? (msg.addressTableLookups ?? []) : [];
    if (creates.length && lookups.length) {
      const tables = await read(lookups.map((l) => l.lookupTableAddress));
      const entries = tables.map((t) => {
        if (!t) throw unavailable();
        return parseLookupTable(Buffer.from(t.data[0], "base64"));
      });
      for (const field of ["writableIndexes", "readonlyIndexes"] as const) {
        lookups.forEach((lookup, i) => {
          for (const index of lookup[field]) {
            const key = entries[i]?.[index];
            if (!key) throw unavailable();
            keys.push(key);
          }
        });
      }
    }
    const accounts = new Map<Address, { mint: Address; program: Address }>();
    for (const ix of creates) {
      const [, ata, , mint, , program] = (ix.accountIndices ?? []).map((i) => keys[i]);
      if (!ata || !mint || !program) throw unavailable();
      accounts.set(ata, { mint, program });
    }
    const [{ value: balance }, held] = await Promise.all([
      rpc<{ value: number }>("getBalance", [wallet, confirmed]),
      read([...accounts.keys()]),
    ]);
    let need = fee;
    for (const [i, { mint, program }] of [...accounts.values()].entries()) {
      const funded = held[i]?.lamports ?? 0;
      if (held[i]?.data[0]) continue;
      const size = await accountSize(rpc, wallet, mint, program);
      const rent = await rpc<number>("getMinimumBalanceForRentExemption", [size, confirmed]);
      if (!Number.isSafeInteger(rent) || rent <= 0) throw unavailable();
      need += Math.max(0, rent - funded);
    }
    if (!Number.isSafeInteger(balance) || balance < 0 || !Number.isSafeInteger(need)) throw unavailable();
    return { balance, need };
  };
}
