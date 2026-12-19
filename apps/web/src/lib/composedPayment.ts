import {
  AccountRole,
  type Address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  isSolanaError,
  pipe,
  SOLANA_ERROR__TRANSACTION__TOO_MANY_ACCOUNT_ADDRESSES,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { COMPUTE_BUDGET, computeBudgetInstruction } from "./tokenSwap";
import { assertFits, TransactionTooLarge } from "./txs";

export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
/** No account has this address, so a table entry blanked with it is never matched. */
const NOT_LOOKED_UP = "" as Address;
/** The swap's own unit limit (tag 2) and unit price (tag 3) give way to ours; its heap or data-size requests stay. */
const setsUnitsOrPrice = (ix: Instruction) =>
  ix.programAddress === COMPUTE_BUDGET && (ix.data?.[0] === 2 || ix.data?.[0] === 3);

/** The memo program's first version: a memo through it is a memo too. */
const MEMO_V1_PROGRAM = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

/** The compute units of a Pack's memo and transfer: 43,453 measured on devnet with a 116-byte memo. */
export const PACK_PAYMENT_UNITS = 60_000;
/** The most compute units one transaction may ask for. */
const MAX_UNITS = 1_400_000;
/**
 * The limit for a swap measured at `swapUnits` and the Pack's payment behind it. The swap gets a quarter more than its
 * measure: a route that uses every measured unit fails, and here it would fail the Pack with it. The fee is the unit
 * price times this limit, so the room costs a quarter more priority fee.
 */
const unitLimit = (swapUnits: number) =>
  Math.min(Math.ceil(swapUnits * 1.25) + PACK_PAYMENT_UNITS, MAX_UNITS);

type Message = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
type Compiled = Message & { version: "legacy" | 0 };

function decoded(bytes: Uint8Array): { message: Compiled; signers: string[] } {
  const tx = getTransactionDecoder().decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version !== "legacy" && message.version !== 0) throw new Error("an unknown message version");
  return { message: message as Compiled, signers: Object.keys(tx.signatures) };
}

/** Lookup tables' entries by table address, as the chain holds them. */
export type TableEntries = Readonly<Record<string, readonly string[]>>;

const lookupsOf = (message: Compiled) =>
  "addressTableLookups" in message ? (message.addressTableLookups ?? []) : [];

/** The lookup tables a transaction loads accounts from: what a reader needs to see its payment's accounts. */
export function tablesNamedIn(bytes: Uint8Array): Address[] {
  try {
    return lookupsOf(decoded(bytes).message).map((l) => l.lookupTableAddress);
  } catch {
    return [];
  }
}

/**
 * The tables a landed transaction loaded from, rebuilt from the addresses the chain recorded it loading (its
 * `loadedAddresses`): a table deactivated or closed since still reads as it did. Undefined when they do not match its
 * lookups, or one place would hold two addresses.
 */
export function tablesFromLoaded(
  bytes: Uint8Array,
  loaded: { writable: readonly string[]; readonly: readonly string[] },
): TableEntries | undefined {
  let lookups: ReturnType<typeof lookupsOf>;
  try {
    lookups = lookupsOf(decoded(bytes).message);
  } catch {
    return undefined;
  }
  const out: Record<string, string[]> = {};
  const place = (addresses: readonly string[], pick: (l: (typeof lookups)[number]) => readonly number[]) => {
    let at = 0;
    for (const lookup of lookups) {
      const entries = out[lookup.lookupTableAddress] ?? [];
      out[lookup.lookupTableAddress] = entries;
      for (const index of pick(lookup)) {
        const address = addresses[at++];
        if (!address || (entries[index] !== undefined && entries[index] !== address)) return false;
        entries[index] = address;
      }
    }
    return at === addresses.length;
  };
  if (!place(loaded.writable, (l) => l.writableIndexes) || !place(loaded.readonly, (l) => l.readonlyIndexes))
    return undefined;
  return out;
}

/**
 * An instruction of a compiled message, its accounts read where the chain reads them: in the message itself, then those
 * loaded from `tables`, every writable load before every read-only one. Undefined when one is not in the message or the
 * tables given.
 */
function messageInstruction(message: Compiled, index: number, tables: TableEntries): Instruction | undefined {
  const { staticAccounts, header } = message;
  const ix = message.instructions[index];
  const programAddress = ix && staticAccounts[ix.programAddressIndex];
  if (!ix || !programAddress) return undefined;
  const lookups = lookupsOf(message);
  const loaded = [
    ...lookups.flatMap((l) => l.writableIndexes.map((i) => tables[l.lookupTableAddress]?.[i])),
    ...lookups.flatMap((l) => l.readonlyIndexes.map((i) => tables[l.lookupTableAddress]?.[i])),
  ];
  const writableLoads = lookups.reduce((n, l) => n + l.writableIndexes.length, 0);
  const lastWritableSigner = header.numSignerAccounts - header.numReadonlySignerAccounts;
  const lastWritable = staticAccounts.length - header.numReadonlyNonSignerAccounts;
  const accounts = [];
  for (const i of ix.accountIndices ?? []) {
    if (i >= staticAccounts.length) {
      const at = i - staticAccounts.length;
      const account = loaded[at];
      if (!account) return undefined;
      accounts.push({
        address: account as Address,
        role: at < writableLoads ? AccountRole.WRITABLE : AccountRole.READONLY,
      });
      continue;
    }
    const account = staticAccounts[i];
    if (!account) return undefined;
    const signer = i < header.numSignerAccounts;
    const writable = signer ? i < lastWritableSigner : i < lastWritable;
    accounts.push({
      address: account,
      role: signer
        ? writable
          ? AccountRole.WRITABLE_SIGNER
          : AccountRole.READONLY_SIGNER
        : writable
          ? AccountRole.WRITABLE
          : AccountRole.READONLY,
    });
  }
  return {
    programAddress,
    ...(accounts.length ? { accounts } : {}),
    data: new Uint8Array(ix.data ?? new Uint8Array()),
  };
}

/** `blockhash`: the issued payment's, which also bounds how late the composed one may land. */
export type IssuedPayment = {
  memo: Instruction;
  transfer: Instruction;
  player: Address;
  blockhash: Blockhash;
};

/** The memo and the transfer of the payment Collector Crypt issued for a Pack, exactly as its transaction has them. */
export function issuedPayment(issued: Uint8Array): IssuedPayment {
  const { message, signers } = decoded(issued);
  // The vault's own payment loads nothing from a table: an issue that did is not read as one.
  const all = message.instructions.map((_, i) => messageInstruction(message, i, {}));
  const only = (program: string) => {
    const found = all.filter((ix) => ix?.programAddress === program);
    if (found.length !== 1 || !found[0]) throw new Error("This is not a Pack payment.");
    return found[0];
  };
  const memo = only(MEMO_PROGRAM);
  const transfer = only(TOKEN_PROGRAM);
  const player = transfer.accounts?.[3]?.address;
  if (!player || signers.length !== 2 || signers[1] !== player || memo.accounts?.length)
    throw new Error("This is not a Pack payment.");
  if (all.indexOf(memo) > all.indexOf(transfer)) throw new Error("This is not a Pack payment.");
  return { memo, transfer, player, blockhash: message.lifetimeToken as Blockhash };
}

/**
 * One transaction the Player alone signs: `front` (a swap into USDC), then the Pack's memo and its transfer to the vault's
 * treasury exactly as issued, under the issued blockhash, so it can land no later than the vault's own payment could. It
 * lands whole or not at all, so a swap that fails pays nothing and a payment that fails undoes the swap. Throws
 * `TransactionTooLarge` past Solana's limit.
 */
export function composePackPayment(input: {
  issued: Uint8Array;
  player: Address;
  front: Instruction[];
  computeUnits: number;
  unitPrice: bigint;
  lookupTables: Record<Address, Address[]>;
}): Uint8Array {
  const { memo, transfer, player, blockhash } = issuedPayment(input.issued);
  if (player !== input.player) throw new Error("This Pack payment was issued for another wallet.");
  // The server checks the payment without reading a lookup table, so its accounts stay in the message itself. A table
  // keeps its length: an entry's place in it is the index the chain reads, so a kept account's place is blanked, never
  // removed.
  const kept = new Set<string>(transfer.accounts?.map((a) => a.address));
  const tables = Object.fromEntries(
    Object.entries(input.lookupTables).map(([table, entries]) => [
      table,
      entries.map((entry) => (kept.has(entry) ? NOT_LOOKED_UP : entry)),
    ]),
  ) as Record<Address, Address[]>;
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(input.player, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash, lastValidBlockHeight: 0n }, m),
    (m) =>
      appendTransactionMessageInstructions(
        [
          computeBudgetInstruction(2, BigInt(unitLimit(input.computeUnits))),
          computeBudgetInstruction(3, input.unitPrice),
          ...input.front.filter((ix) => !setsUnitsOrPrice(ix)),
          memo,
          transfer,
        ],
        m,
      ),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, tables),
  );
  try {
    return assertFits(new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))));
  } catch (error) {
    // Past 64 accounts a transaction cannot be sent either: the same answer as past the byte limit.
    if (isSolanaError(error, SOLANA_ERROR__TRANSACTION__TOO_MANY_ACCOUNT_ADDRESSES))
      throw new TransactionTooLarge();
    throw error;
  }
}

const signs = (role: AccountRole) =>
  role === AccountRole.READONLY_SIGNER || role === AccountRole.WRITABLE_SIGNER;

/**
 * Whether `built` is the issued instruction: the same program, the same data and the same accounts in the same order. Only
 * the fee payer may differ, and only by being writable: it signs the issued payment read-only and pays the fee of ours.
 */
export function sameInstruction(issued: Instruction, built: Instruction, feePayer: string): boolean {
  const [a, b] = [issued.accounts ?? [], built.accounts ?? []];
  const [x, y] = [issued.data ?? new Uint8Array(), built.data ?? new Uint8Array()];
  return (
    issued.programAddress === built.programAddress &&
    x.length === y.length &&
    x.every((byte, i) => byte === y[i]) &&
    a.length === b.length &&
    a.every((account, i) => {
      const other = b[i];
      if (!other || account.address !== other.address) return false;
      if (account.role === other.role) return true;
      return (
        account.address === feePayer && signs(account.role) && other.role === AccountRole.WRITABLE_SIGNER
      );
    })
  );
}

export type PaymentIn =
  | {
      ok: true;
      version: "legacy" | 0;
      feePayer: string;
      signers: string[];
      blockhash: string;
      /** Every instruction's program, in order. */
      programs: string[];
      memo: Instruction;
      transfer: Instruction;
      /** How many accounts the transaction takes from lookup tables. */
      lookedUp: number;
    }
  | { ok: false; check: string; reason: string };

/**
 * The Pack payment in a transaction: its one memo and the token transfer straight after it. Instructions may come before
 * the pair (a swap) and after it (a wallet's own guard): neither can change what the pair pays once the whole lands.
 */
export function paymentIn(bytes: Uint8Array, tables: TableEntries = {}): PaymentIn {
  // `check` is the short name a refusal is told by: on a phone, its page shows nothing more.
  const no = (check: string, reason: string): PaymentIn => ({ ok: false, check, reason });
  let read: ReturnType<typeof decoded>;
  try {
    read = decoded(bytes);
  } catch {
    return no("decode", "the transaction does not decode");
  }
  const { message, signers } = read;
  const programs = message.instructions.map((ix) => message.staticAccounts[ix.programAddressIndex]);
  if (programs.some((program) => !program))
    return no("program", "an instruction's program is not in the message");
  const memos = programs.flatMap((program, i) =>
    program === MEMO_PROGRAM || program === MEMO_V1_PROGRAM ? [i] : [],
  );
  if (memos.length > 1) return no("second-memo", "the transaction holds a second memo");
  const at = memos[0];
  if (at === undefined || programs[at] !== MEMO_PROGRAM || programs[at + 1] !== TOKEN_PROGRAM)
    return no("no-payment", "the transaction holds no memo followed by a token transfer");
  const memo = messageInstruction(message, at, tables);
  const transfer = messageInstruction(message, at + 1, tables);
  if (!memo || !transfer)
    return no(
      "looked-up",
      "the payment's accounts are neither in the transaction nor in the tables read for it",
    );
  const lookups = lookupsOf(message);
  return {
    ok: true,
    version: message.version,
    feePayer: message.staticAccounts[0] as string,
    signers,
    blockhash: message.lifetimeToken,
    programs: programs as string[],
    memo,
    transfer,
    lookedUp: lookups.reduce((n, l) => n + l.writableIndexes.length + l.readonlyIndexes.length, 0),
  };
}
