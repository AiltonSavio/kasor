import {
  buildSignedTransaction,
  CARD_MARGIN_PROGRAM_ADDRESS,
  type Config,
  DEFAULT_SOLD_EVENT_DISCRIMINATOR,
  decodeConfig,
  findConfigPda,
  getDefaultSoldEventDecoder,
  getLoanDecoder,
  getLoanSize,
  getReclaimedEventDecoder,
  getSettledEventDecoder,
  LOAN_DISCRIMINATOR,
  type Loan,
  LoanState,
  RECLAIMED_EVENT_DISCRIMINATOR,
  SETTLED_EVENT_DISCRIMINATOR,
} from "@card-margin/sdk";
import {
  type Address,
  type Blockhash,
  createSolanaRpc,
  fetchEncodedAccount,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  type Instruction,
  type Signature,
  type TransactionSigner,
} from "@solana/kit";
import { fetchAddressLookupTable } from "@solana-program/address-lookup-table";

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
  getAccount(address: Address): Promise<RawAccount | null>;
  getLatestBlockhash(): Promise<BlockhashLifetime>;
}

export type SendResult =
  | { ok: true; signature: string }
  /** `programError` is the name of our program's error when the transaction failed in it. */
  | { ok: false; error: string; programError?: string };

/** How a Loan that is gone ended, from the exit event in its last transaction. */
export type LoanExit =
  | {
      kind: "default-sold";
      signature: string;
      buyer: Address;
      price: bigint;
      toPool: bigint;
      toPlayer: bigint;
    }
  | { kind: "settled"; signature: string; caller: Address; price: bigint }
  | { kind: "reclaimed"; signature: string };

/** What the Settle Bot reads and sends. */
export interface BotChain extends Chain {
  listDrawnLoans(): Promise<{ address: Address; loan: Loan }[]>;
  getBalance(address: Address): Promise<bigint>;
  /** How Loan number `loanNumber` at `loan` ended, or null when the history shows no exit event. May throw when it cannot be read. */
  exitOf(loan: Address, loanNumber: bigint): Promise<LoanExit | null>;
  send(input: { feePayer: TransactionSigner; instructions: Instruction[] }): Promise<SendResult>;
}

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
  const account = await fetchAddressLookupTable(createSolanaRpc(rpcUrl), table, { commitment: "confirmed" });
  return { [table]: [...account.data.addresses] };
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
    if (is(DEFAULT_SOLD_EVENT_DISCRIMINATOR as Uint8Array)) {
      const event = getDefaultSoldEventDecoder().decode(bytes);
      if (event.loanNumber === loanNumber) {
        return {
          kind: "default-sold",
          signature,
          buyer: event.buyer,
          price: event.price,
          toPool: event.toPool,
          toPlayer: event.toPlayer,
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
  /** Address lookup tables (address to its addresses) the Settle transaction is compressed with. */
  lookupTables?: Record<Address, Address[]>;
  confirmTimeoutMs?: number;
  /** Simulate each transaction instead of sending it; `send` then reports a failure that says what the simulation found. */
  dryRun?: boolean;
}): BotChain {
  const rpc = createSolanaRpc(options.rpcUrl);
  const confirmTimeoutMs = options.confirmTimeoutMs ?? 60_000;
  const base58 = getBase58Decoder();

  const getAccount = async (address: Address): Promise<RawAccount | null> => {
    const account = await fetchEncodedAccount(rpc, address, { commitment: "confirmed" });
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

    async getBalance(address) {
      return (await rpc.getBalance(address, { commitment: "confirmed" }).send()).value;
    },

    async send({ feePayer, instructions }) {
      let signature: Signature;
      let lastValidBlockHeight: bigint;
      try {
        const lifetime = await this.getLatestBlockhash();
        lastValidBlockHeight = lifetime.lastValidBlockHeight;
        const signed = await buildSignedTransaction({
          feePayer,
          instructions,
          blockhash: lifetime,
          lookupTables: options.lookupTables,
        });
        if (options.dryRun) {
          const wire = getBase64EncodedWireTransaction(signed);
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
        signature = await rpc
          .sendTransaction(getBase64EncodedWireTransaction(signed), {
            encoding: "base64",
            preflightCommitment: "confirmed",
          })
          .send();
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          programError: programErrorName(error),
        };
      }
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
      return {
        ok: false,
        error: `${signature} was not confirmed before its blockhash expired or ${confirmTimeoutMs} ms passed`,
      };
    },
  };
}
