import {
  buildSignedTransaction,
  CARD_MARGIN_PROGRAM_ADDRESS,
  type Config,
  decodeConfig,
  FORFEITED_EVENT_DISCRIMINATOR,
  findConfigPda,
  getForfeitedEventDecoder,
  getLoanDecoder,
  getLoanSize,
  getReclaimedEventDecoder,
  getSettledEventDecoder,
  LOAN_DISCRIMINATOR,
  type Loan,
  LoanState,
  RECLAIMED_EVENT_DISCRIMINATOR,
  SETTLED_EVENT_DISCRIMINATOR,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TransactionTooLargeError,
} from "@card-margin/sdk";
import {
  type Address,
  type Blockhash,
  fetchEncodedAccount,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  type Instruction,
  isSolanaError,
  type Signature,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  type TransactionSigner,
} from "@solana/kit";
import { decodeAddressLookupTable, fetchAddressLookupTable } from "@solana-program/address-lookup-table";
import { checkPnftTable } from "./pnft-table";
import { createRetryingRpc } from "./rpc-retry";

export interface RawAccount {
  address: Address;
  owner: Address;
  data: Uint8Array;
}

export interface BlockhashLifetime {
  blockhash: Blockhash;
  lastValidBlockHeight: bigint;
}

/** What the Attestor reads from the chain. */
export interface Chain {
  getConfig(): Promise<Config>;
  getLoan(address: Address): Promise<Loan | null>;
  /** At `confirmed`; `finalized` for what must not change under a fork, such as the entries of a lookup table. */
  getAccount(address: Address, options?: { finalized?: boolean }): Promise<RawAccount | null>;
  getLatestBlockhash(): Promise<BlockhashLifetime>;
}

export type SendResult =
  | { ok: true; signature: string }
  /**
   * The transaction was sent but its outcome is not known: `signature` and the last block height its blockhash is valid
   * for let the caller find out later with `signatureStatus`.
   */
  | {
      ok: false;
      error: string;
      programError?: string;
      uncertain: { signature: string; lastValidBlockHeight: bigint };
    }
  /** `programError` is the name of our program's error when the transaction failed in it. */
  | { ok: false; error: string; programError?: string; uncertain?: undefined };

/** How a Loan that is gone ended, from the exit event in its last transaction. */
export type LoanExit =
  | {
      kind: "forfeited";
      signature: string;
      caller: Address;
      principal: bigint;
      receiptBalance: bigint;
      receiptSwept: bigint;
    }
  | { kind: "settled"; signature: string; caller: Address; price: bigint }
  | { kind: "reclaimed"; signature: string };

/** What the Settle Bot reads and sends. */
export interface BotChain extends Chain {
  listDrawnLoans(): Promise<{ address: Address; loan: Loan }[]>;
  getBalance(address: Address): Promise<bigint>;
  /**
   * What became of a transaction that was sent: `confirmed`, `failed` (it failed on chain, or its blockhash expired without
   * it ever landing, so it never will), or `unknown` (not seen yet and its blockhash is still valid).
   */
  signatureStatus(
    signature: string,
    lastValidBlockHeight: bigint,
  ): Promise<"confirmed" | "failed" | "unknown">;
  /** How Loan number `loanNumber` at `loan` ended, or null when the history shows no exit event. May throw when it cannot be read. */
  exitOf(loan: Address, loanNumber: bigint): Promise<LoanExit | null>;
  /**
   * Whether a transaction that landed for this Loan carries the Attestor's signature `attestorSignature` (base58): the proof
   * that the Draw the Player signed is the one that was attested.
   */
  findAttestedDraw(loan: Address, attestorSignature: string): Promise<boolean>;
  /**
   * Runs the transaction against the cluster without sending it (signatures are not checked): whether Token Metadata and the
   * programs under it would accept it right now. The Bot uses it only where it has to choose between two accounts to pass.
   */
  simulate(input: {
    feePayer: TransactionSigner;
    instructions: Instruction[];
    standard: number;
  }): Promise<SimulateResult>;
  /** `beforeBroadcast` runs with the signature just before the transaction is sent; it is where the signature is written down. */
  send(input: {
    feePayer: TransactionSigner;
    instructions: Instruction[];
    /** The Card's standard: it decides which lookup table the transaction is compressed with. */
    standard: number;
    beforeBroadcast?: (pending: { signature: string; lastValidBlockHeight: bigint }) => Promise<void>;
  }): Promise<SendResult>;
}

/** `failedProgram` is the program whose log line says it failed first, which is the innermost one: the cause, not its callers. */
export type SimulateResult =
  | { ok: true }
  | { ok: false; error: string; programError?: string; failedProgram?: Address };

/** The innermost program that failed in a transaction's logs: the first `Program <id> failed` line. */
export function failedProgramFromLogs(logs: readonly string[]): Address | undefined {
  for (const line of logs) {
    const m = /^Program (\w{32,44}) failed/.exec(line);
    if (m?.[1]) return m[1] as Address;
  }
  return undefined;
}

/** The most a transaction can be on the wire. */
export const PACKET_LIMIT = 1_232;
/** The `programError` of a send that was refused before anything left this process because the transaction does not fit. */
export const TRANSACTION_TOO_LARGE = "transaction-too-large";

/** Offset of `state` in a Loan account: the discriminator, then `version`, `bump` and `custody_bump`. */
export const LOAN_STATE_OFFSET = 8 + 3;

/** The name of our program's error in a failed transaction: Anchor's `Error Code` log line, else the `Custom` code. */
export function programErrorName(error: unknown): string | undefined {
  const json = (() => {
    try {
      return JSON.stringify(error, (_, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
    } catch {
      return "";
    }
  })();
  const text = `${json} ${error instanceof Error ? error.message : ""}`;
  const named = /Error Code: (\w+)/.exec(text);
  if (named?.[1]) return named[1];
  const custom = /"Custom":(\d+)/.exec(text) ?? /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (custom?.[1])
    return `custom-error-${custom[0].startsWith('"Custom"') ? custom[1] : Number.parseInt(custom[1], 16)}`;
  return undefined;
}

/** The addresses a lookup table holds, to compress the Settle transaction with. */
export async function loadLookupTable(rpcUrl: string, table: Address): Promise<Record<Address, Address[]>> {
  // finalized: the Draws signed on it must not resolve an index a fork could take back
  const account = await fetchAddressLookupTable(createRetryingRpc(rpcUrl), table, {
    commitment: "finalized",
  });
  return { [table]: [...account.data.addresses] };
}

/**
 * Our own lookup table for programmable NFTs, loaded for use: checked first (it exists, has no authority, is not
 * deactivated, holds the program's own accounts), so a table anyone can change, such as Collector Crypt's, is refused at start.
 */
export async function loadOurPnftTable(
  rpcUrl: string,
  table: Address,
  usdcMint: Address,
): Promise<Record<Address, Address[]>> {
  const account = await fetchEncodedAccount(createRetryingRpc(rpcUrl), table, { commitment: "finalized" });
  const state = account.exists
    ? (() => {
        const { data } = decodeAddressLookupTable(account);
        return {
          addresses: [...data.addresses],
          authority: data.authority.__option === "Some" ? data.authority.value : null,
          deactivationSlot: data.deactivationSlot,
        };
      })()
    : null;
  await checkPnftTable(state, { usdcMint });
  return { [table]: state?.addresses ?? [] };
}

/**
 * The exit event of Loan number `loanNumber` in one transaction's logs, if it has one. A Loan address is reused when the
 * same Card is deposited again, so an event for another number is not this Loan's exit.
 */
export function exitFromLogs(
  signature: string,
  logs: readonly string[],
  loanNumber: bigint,
): LoanExit | null {
  for (const line of logs) {
    if (!line.startsWith("Program data: ")) continue;
    const bytes = new Uint8Array(getBase64Encoder().encode(line.slice("Program data: ".length)));
    const is = (discriminator: Uint8Array) => discriminator.every((b, i) => bytes[i] === b);
    if (is(FORFEITED_EVENT_DISCRIMINATOR as Uint8Array)) {
      const event = getForfeitedEventDecoder().decode(bytes);
      if (event.loanNumber === loanNumber) {
        return {
          kind: "forfeited",
          signature,
          caller: event.caller,
          principal: event.principal,
          receiptBalance: event.receiptBalance,
          receiptSwept: event.receiptSwept,
        };
      }
    } else if (is(SETTLED_EVENT_DISCRIMINATOR as Uint8Array)) {
      const event = getSettledEventDecoder().decode(bytes);
      if (event.loanNumber === loanNumber)
        return { kind: "settled", signature, caller: event.caller, price: event.price };
    } else if (is(RECLAIMED_EVENT_DISCRIMINATOR as Uint8Array)) {
      const event = getReclaimedEventDecoder().decode(bytes);
      if (event.loanNumber === loanNumber) return { kind: "reclaimed", signature };
    }
  }
  return null;
}

/** The exit of Loan number `loanNumber` in a history of transactions, newest first. */
export function exitFromHistory(
  loanNumber: bigint,
  history: readonly { signature: string; logs: readonly string[] }[],
): LoanExit | null {
  for (const { signature, logs } of history) {
    const exit = exitFromLogs(signature, logs, loanNumber);
    if (exit) return exit;
  }
  return null;
}

export function createChain(options: {
  rpcUrl: string;
  /** Replaces the RPC client built from `rpcUrl`; for tests. */
  rpc?: ReturnType<typeof createRetryingRpc>;
  /** Address lookup tables (address to its addresses) a Core Card's transaction is compressed with. */
  lookupTables?: Record<Address, Address[]>;
  /** Our own lookup table for programmable NFTs: a pNFT's transaction is compressed with this alone, never with the Core one. */
  pnftLookupTables?: Record<Address, Address[]>;
  confirmTimeoutMs?: number;
  /** Simulate each transaction instead of sending it; `send` then reports a failure that says what the simulation found. */
  dryRun?: boolean;
  /** Called before each wait after an HTTP 429 from the RPC endpoint (logged, never alerted). */
  onRpcRetry?: (info: { attempt: number; waitMs: number }) => void;
}): BotChain {
  const rpc = options.rpc ?? createRetryingRpc(options.rpcUrl, { onRetry: options.onRpcRetry });
  const confirmTimeoutMs = options.confirmTimeoutMs ?? 60_000;
  const base58 = getBase58Decoder();
  const tablesFor = (standard: number) =>
    standard === STANDARD_PNFT || standard === STANDARD_LEGACY
      ? options.pnftLookupTables
      : options.lookupTables;

  const getAccount = async (address: Address, read?: { finalized?: boolean }): Promise<RawAccount | null> => {
    const account = await fetchEncodedAccount(rpc, address, {
      commitment: read?.finalized ? "finalized" : "confirmed",
    });
    return account.exists
      ? { address, owner: account.programAddress, data: new Uint8Array(account.data) }
      : null;
  };

  return {
    async getConfig() {
      const [config] = await findConfigPda();
      const account = await fetchEncodedAccount(rpc, config, { commitment: "confirmed" });
      if (!account.exists) throw new Error(`the Config account ${config} does not exist`);
      return decodeConfig(account).data;
    },

    async getLoan(address) {
      const account = await getAccount(address);
      if (!account || account.owner !== CARD_MARGIN_PROGRAM_ADDRESS) return null;
      return getLoanDecoder().decode(account.data);
    },

    getAccount,

    async getLatestBlockhash() {
      return (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
    },

    async listDrawnLoans() {
      const accounts = await rpc
        .getProgramAccounts(CARD_MARGIN_PROGRAM_ADDRESS, {
          commitment: "confirmed",
          encoding: "base64",
          filters: [
            { dataSize: BigInt(getLoanSize()) },
            { memcmp: { offset: 0n, bytes: base58.decode(LOAN_DISCRIMINATOR) as never, encoding: "base58" } },
            {
              memcmp: {
                offset: BigInt(LOAN_STATE_OFFSET),
                bytes: base58.decode(new Uint8Array([LoanState.Drawn])) as never,
                encoding: "base58",
              },
            },
          ],
        })
        .send();
      return accounts.map(({ pubkey, account }) => ({
        address: pubkey,
        loan: getLoanDecoder().decode(new Uint8Array(getBase64Encoder().encode(account.data[0]))),
      }));
    },

    async exitOf(loan, loanNumber) {
      const signatures = await rpc
        .getSignaturesForAddress(loan, { limit: 10, commitment: "confirmed" })
        .send();
      for (const entry of signatures) {
        if (entry.err) continue;
        const tx = await rpc
          .getTransaction(entry.signature, {
            maxSupportedTransactionVersion: 0,
            encoding: "json",
            commitment: "confirmed",
          })
          .send();
        const exit = exitFromLogs(entry.signature, tx?.meta?.logMessages ?? [], loanNumber);
        if (exit) return exit;
      }
      return null;
    },

    async findAttestedDraw(loan, attestorSignature) {
      const signatures = await rpc
        .getSignaturesForAddress(loan, { limit: 10, commitment: "confirmed" })
        .send();
      for (const entry of signatures) {
        if (entry.err) continue;
        const tx = await rpc
          .getTransaction(entry.signature, {
            maxSupportedTransactionVersion: 0,
            encoding: "json",
            commitment: "confirmed",
          })
          .send();
        if (tx?.transaction.signatures.includes(attestorSignature as never)) return true;
      }
      return false;
    },

    async getBalance(address) {
      return (await rpc.getBalance(address, { commitment: "confirmed" }).send()).value;
    },

    async signatureStatus(signature, lastValidBlockHeight) {
      const [status] = (
        await rpc.getSignatureStatuses([signature as Signature], { searchTransactionHistory: true }).send()
      ).value;
      if (status?.err) return "failed";
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized")
        return "confirmed";
      const height = await rpc.getBlockHeight({ commitment: "confirmed" }).send();
      return height > lastValidBlockHeight ? "failed" : "unknown";
    },

    async simulate({ feePayer, instructions, standard }) {
      try {
        const lifetime = await this.getLatestBlockhash();
        const signed = await buildSignedTransaction({
          feePayer,
          instructions,
          blockhash: lifetime,
          lookupTables: tablesFor(standard),
        });
        const { value } = await rpc
          .simulateTransaction(getBase64EncodedWireTransaction(signed), {
            encoding: "base64",
            commitment: "confirmed",
            sigVerify: false,
          })
          .send();
        if (!value.err) return { ok: true };
        return {
          ok: false,
          error: `simulation failed ${JSON.stringify(value.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
          programError: programErrorName({ logs: value.logs ?? [] }),
          failedProgram: failedProgramFromLogs(value.logs ?? []),
        };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          programError: programErrorName(error),
        };
      }
    },

    async send({ feePayer, instructions, standard, beforeBroadcast }) {
      let signature: Signature;
      let lastValidBlockHeight: bigint;
      let wire: ReturnType<typeof getBase64EncodedWireTransaction>;
      try {
        const lifetime = await this.getLatestBlockhash();
        lastValidBlockHeight = lifetime.lastValidBlockHeight;
        const signed = await buildSignedTransaction({
          feePayer,
          instructions,
          blockhash: lifetime,
          lookupTables: tablesFor(standard),
        });
        signature = getSignatureFromTransaction(signed);
        wire = getBase64EncodedWireTransaction(signed);
        if (options.dryRun) {
          const { value } = await rpc
            .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed", sigVerify: false })
            .send();
          const logs = value.logs ?? [];
          return {
            ok: false,
            error: `dry run, not sent: simulation ${value.err ? `failed ${JSON.stringify(value.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}` : "succeeded"} (${value.unitsConsumed} compute units)`,
            programError: programErrorName({ logs }),
          };
        }
      } catch (error) {
        // Measured by the SDK before anything is signed, broadcast or written down: a transaction that does not fit would
        // fail at the RPC, and for a Settle that is a failure nobody should have to wait for.
        if (error instanceof TransactionTooLargeError) {
          return {
            ok: false,
            error: `the transaction is ${error.size} bytes, over the ${error.limit} byte limit, and was not sent`,
            programError: TRANSACTION_TOO_LARGE,
          };
        }
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          programError: programErrorName(error),
        };
      }
      // Written down before it is broadcast: an error or a crash from here on leaves the outcome unknown, not lost.
      await beforeBroadcast?.({ signature, lastValidBlockHeight });
      try {
        await rpc.sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" }).send();
      } catch (error) {
        // A refusal at the preflight simulation means the transaction never entered the cluster. Any other failure (the
        // connection dropped, a timeout) leaves it unknown whether the cluster received it.
        const definitive = isSolanaError(
          error,
          SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
        );
        const failure = {
          ok: false as const,
          error: error instanceof Error ? error.message : String(error),
          programError: programErrorName(error),
        };
        return definitive ? failure : { ...failure, uncertain: { signature, lastValidBlockHeight } };
      }
      try {
        const deadline = Date.now() + confirmTimeoutMs;
        while (Date.now() < deadline) {
          const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
          if (status?.err) {
            return {
              ok: false,
              error: `${signature} failed: ${JSON.stringify(status.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
              programError: programErrorName(status.err),
            };
          }
          if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
            return { ok: true, signature };
          }
          if ((await rpc.getBlockHeight({ commitment: "confirmed" }).send()) > lastValidBlockHeight) break;
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
        // Its blockhash may have expired a moment ago: look once more before calling the outcome unknown.
        const final = await this.signatureStatus(signature, lastValidBlockHeight).catch(
          () => "unknown" as const,
        );
        if (final === "confirmed") return { ok: true, signature };
        const error = `${signature} was not confirmed within ${confirmTimeoutMs} ms`;
        if (final === "failed")
          return { ok: false, error: `${error}; it did not land before its blockhash expired` };
        return { ok: false, error, uncertain: { signature, lastValidBlockHeight } };
      } catch (error) {
        // The transaction was broadcast and the cluster could not be asked what became of it: unknown, not failed.
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          uncertain: { signature, lastValidBlockHeight },
        };
      }
    },
  };
}
