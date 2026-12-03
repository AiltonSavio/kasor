import {
  buildSignedTransaction,
  type Config,
  decodeConfig,
  FORFEITED_EVENT_DISCRIMINATOR,
  findConfigPda,
  getForfeitedEventDecoder,
  getLoanDecoder,
  getLoanSize,
  getReclaimedEventDecoder,
  getSettledEventDecoder,
  KASOR_PROGRAM_ADDRESS,
  LOAN_DISCRIMINATOR,
  type Loan,
  LoanState,
  RECLAIMED_EVENT_DISCRIMINATOR,
  SETTLED_EVENT_DISCRIMINATOR,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TransactionTooLargeError,
} from "@kasor/sdk";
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
import { fetchAddressLookupTable } from "@solana-program/address-lookup-table";
import { checkPnftTable, tableStateOf } from "./pnft-table";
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

export interface Chain {
  getConfig(): Promise<Config>;
  getLoan(address: Address): Promise<Loan | null>;
  getAccount(address: Address, options?: { finalized?: boolean }): Promise<RawAccount | null>;
  getLatestBlockhash(): Promise<BlockhashLifetime>;
}

export type SendResult =
  | { ok: true; signature: string }
  | {
      ok: false;
      error: string;
      programError?: string;
      uncertain: { signature: string; lastValidBlockHeight: bigint };
    }
  | { ok: false; error: string; programError?: string; uncertain?: undefined };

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

export interface BotChain extends Chain {
  listDrawnLoans(): Promise<{ address: Address; loan: Loan }[]>;
  getBalance(address: Address): Promise<bigint>;
  signatureStatus(
    signature: string,
    lastValidBlockHeight: bigint,
  ): Promise<"confirmed" | "failed" | "unknown">;
  exitOf(loan: Address, loanNumber: bigint): Promise<LoanExit | null>;
  findAttestedDraw(loan: Address, attestorSignature: string): Promise<boolean>;
  simulate(input: {
    feePayer: TransactionSigner;
    instructions: Instruction[];
    standard: number;
  }): Promise<SimulateResult>;
  send(input: {
    feePayer: TransactionSigner;
    instructions: Instruction[];
    standard: number;
    beforeBroadcast?: (pending: { signature: string; lastValidBlockHeight: bigint }) => Promise<void>;
  }): Promise<SendResult>;
}

export type SimulateResult =
  | { ok: true }
  | { ok: false; error: string; programError?: string; failedProgram?: Address };

export function failedProgramFromLogs(logs: readonly string[]): Address | undefined {
  for (const line of logs) {
    const m = /^Program (\w{32,44}) failed/.exec(line);
    if (m?.[1]) return m[1] as Address;
  }
  return undefined;
}

export const PACKET_LIMIT = 1_232;
export const TRANSACTION_TOO_LARGE = "transaction-too-large";

export const LOAN_STATE_OFFSET = 8 + 3;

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

export async function loadLookupTable(rpcUrl: string, table: Address): Promise<Record<Address, Address[]>> {
  const account = await fetchAddressLookupTable(createRetryingRpc(rpcUrl), table, {
    commitment: "finalized",
  });
  return { [table]: [...account.data.addresses] };
}

export async function loadOurPnftTable(
  rpcUrl: string,
  table: Address,
  usdcMint: Address,
): Promise<Record<Address, Address[]>> {
  const state = tableStateOf(
    await fetchEncodedAccount(createRetryingRpc(rpcUrl), table, { commitment: "finalized" }),
  );
  await checkPnftTable(state, { usdcMint });
  return { [table]: state?.addresses ?? [] };
}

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
  rpc?: ReturnType<typeof createRetryingRpc>;
  lookupTables?: Record<Address, Address[]>;
  pnftLookupTables?: Record<Address, Address[]>;
  confirmTimeoutMs?: number;
  dryRun?: boolean;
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
      if (!account || account.owner !== KASOR_PROGRAM_ADDRESS) return null;
      return getLoanDecoder().decode(account.data);
    },

    getAccount,

    async getLatestBlockhash() {
      return (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
    },

    async listDrawnLoans() {
      const accounts = await rpc
        .getProgramAccounts(KASOR_PROGRAM_ADDRESS, {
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
      await beforeBroadcast?.({ signature, lastValidBlockHeight });
      try {
        await rpc.sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" }).send();
      } catch (error) {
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
        const final = await this.signatureStatus(signature, lastValidBlockHeight).catch(
          () => "unknown" as const,
        );
        if (final === "confirmed") return { ok: true, signature };
        const error = `${signature} was not confirmed within ${confirmTimeoutMs} ms`;
        if (final === "failed")
          return { ok: false, error: `${error}; it did not land before its blockhash expired` };
        return { ok: false, error, uncertain: { signature, lastValidBlockHeight } };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          uncertain: { signature, lastValidBlockHeight },
        };
      }
    },
  };
}
