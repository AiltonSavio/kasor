import {
  type CardStandard,
  COLLECTOR_CRYPT_TREE,
  COLLECTOR_CRYPT_TREE_SHAPE,
  type CompressedCard,
  type Config,
  type DasCall,
  dasOverHttp,
  decodeConfig,
  FORFEITED_EVENT_DISCRIMINATOR,
  failedProgramFromLogs,
  fetchCompressedCard,
  fetchLostCompressedCard,
  findConfigPda,
  getForfeitedEventDecoder,
  getLoanDecoder,
  getLoanSize,
  getLostCardForfeitedEventDecoder,
  getReclaimedEventDecoder,
  getSettledEventDecoder,
  KASOR_PROGRAM_ADDRESS,
  kasorEventData,
  LOAN_DISCRIMINATOR,
  LOST_CARD_FORFEITED_EVENT_DISCRIMINATOR,
  type Loan,
  LoanState,
  type LookupTables,
  type LostCompressedCard,
  RECLAIMED_EVENT_DISCRIMINATOR,
  type RuleSetSimulation,
  resolveAttempt,
  rpcAttemptChain,
  SETTLED_EVENT_DISCRIMINATOR,
  STANDARD_COMPRESSED,
  type TreeShape,
  treeShapeOf,
  waitForAttempt,
} from "@kasor/sdk";
import {
  type Address,
  type Blockhash,
  fetchEncodedAccount,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  isSolanaError,
  type Signature,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  type Transaction,
  unwrapOption,
} from "@solana/kit";
import { fetchAddressLookupTable } from "@solana-program/address-lookup-table";
import { checkCompressedTable, checkPnftTable, tableStateOf } from "./pnft-table";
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
  getAccountSlice?(address: Address, offset: number, length: number): Promise<RawAccount | null>;
  getLatestBlockhash(): Promise<BlockhashLifetime>;
  /**
   * A compressed Card's leaf and proof from the DAS API, read now (`fetchCompressedCard`): `null` when the address is no live
   * compressed Card or the API has no answer of one moment for it, a throw when the API cannot be asked. A chain without it
   * lends against, settles and forfeits no compressed Card.
   */
  compressedCard?(card: Address): Promise<CompressedCard | null>;
  /**
   * A compressed Card read to close its Loan as lost (`fetchLostCompressedCard`): the leaf now when its Custody can never
   * move it again, `"not-lost"` when it can, `null` when the API has no answer of one moment.
   */
  lostCompressedCard?(card: Address, custody: Address): Promise<LostCompressedCard | "not-lost" | null>;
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
  | { kind: "reclaimed"; signature: string }
  | {
      /** A Loan whose compressed Card left its Custody for good, closed with a forfeiture's books. */
      kind: "lost";
      signature: string;
      caller: Address;
      /** Who the tree showed owning the Card; null when it was burned. */
      ownerNow: Address | null;
      principal: bigint;
      receiptBalance: bigint;
      receiptSwept: bigint;
    };

export interface BotChain extends Chain {
  listDrawnLoans(): Promise<{ address: Address; loan: Loan }[]>;
  /** Loans of compressed Cards deposited and never drawn: the Bot closes those whose Card is lost. */
  listUndrawnCompressedLoans(): Promise<{ address: Address; loan: Loan }[]>;
  getBalance(address: Address): Promise<bigint>;
  signatureStatus(
    signature: string,
    lastValidBlockHeight: bigint,
  ): Promise<"confirmed" | "failed" | "unknown">;
  exitOf(loan: Address, loanNumber: bigint): Promise<LoanExit | null>;
  findAttestedDraw(loan: Address, attestorSignature: string): Promise<boolean>;
  simulateTransaction(transaction: Transaction): Promise<SimulateResult>;
  lookupTableFor(standard: CardStandard): Promise<LookupTables | null>;
  sendTransaction(input: {
    transaction: Transaction;
    lastValidBlockHeight: bigint;
    beforeBroadcast?: (pending: { signature: string; lastValidBlockHeight: bigint }) => Promise<void>;
  }): Promise<SendResult>;
}

export type SimulateResult = RuleSetSimulation;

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

/** Our compressed table, checked (`checkCompressedTable`) before it is used. */
export async function loadOurCompressedTable(
  rpcUrl: string,
  table: Address,
  usdcMint: Address,
): Promise<Record<Address, Address[]>> {
  const state = tableStateOf(
    await fetchEncodedAccount(createRetryingRpc(rpcUrl), table, { commitment: "finalized" }),
  );
  await checkCompressedTable(state, { usdcMint });
  return { [table]: state?.addresses ?? [] };
}

export function exitFromLogs(
  signature: string,
  logs: readonly string[],
  loanNumber: bigint,
): LoanExit | null {
  for (const bytes of kasorEventData(logs)) {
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
    } else if (is(LOST_CARD_FORFEITED_EVENT_DISCRIMINATOR as Uint8Array)) {
      const event = getLostCardForfeitedEventDecoder().decode(bytes);
      if (event.loanNumber === loanNumber) {
        return {
          kind: "lost",
          signature,
          caller: event.caller,
          ownerNow: unwrapOption(event.ownerNow),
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

export interface ChainOptions {
  rpcUrl: string;
  rpc?: ReturnType<typeof createRetryingRpc>;
  lookupTables?: Record<Address, Address[]>;
  pnftLookupTables?: Record<Address, Address[]>;
  /** Our compressed table: a compressed Settle does not fit without it. */
  compressedLookupTables?: Record<Address, Address[]>;
  /** The DAS API; by default the one `rpcUrl` answers. */
  das?: DasCall;
  confirmTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  dryRun?: boolean;
  onRpcRetry?: (info: { attempt: number; waitMs: number }) => void;
}

export function createChain(options: ChainOptions): BotChain {
  const rpc = options.rpc ?? createRetryingRpc(options.rpcUrl, { onRetry: options.onRpcRetry });
  const confirmTimeoutMs = options.confirmTimeoutMs ?? 60_000;
  const justSent = rpcAttemptChain(rpc, "recent");
  const sentEarlier = rpcAttemptChain(rpc, "history");
  const base58 = getBase58Decoder();
  /** Every Loan whose bytes from `Loan.state` on are `from` (the state, then the standard). */
  const listLoans = async (from: Uint8Array) => {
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
              bytes: base58.decode(from) as never,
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
  };
  const getAccount = async (address: Address, read?: { finalized?: boolean }): Promise<RawAccount | null> => {
    const account = await fetchEncodedAccount(rpc, address, {
      commitment: read?.finalized ? "finalized" : "confirmed",
    });
    return account.exists
      ? { address, owner: account.programAddress, data: new Uint8Array(account.data) }
      : null;
  };

  const getAccountSlice = async (
    address: Address,
    offset: number,
    length: number,
  ): Promise<RawAccount | null> => {
    const { value } = await rpc
      .getAccountInfo(address, {
        commitment: "confirmed",
        encoding: "base64",
        dataSlice: { offset, length },
      })
      .send();
    return value
      ? { address, owner: value.owner, data: new Uint8Array(getBase64Encoder().encode(value.data[0])) }
      : null;
  };
  const ourTables: Record<CardStandard, LookupTables | undefined> = {
    core: options.lookupTables,
    pnft: options.pnftLookupTables,
    legacy: options.pnftLookupTables,
    compressed: options.compressedLookupTables,
  };
  const das = options.das ?? dasOverHttp(options.rpcUrl);
  const shapes = new Map<Address, TreeShape>();
  /** A tree's shape never changes: Collector Crypt's is known, and another's account (often a million bytes) is read once. */
  const treeShape = async (tree: Address) => {
    if (tree === COLLECTOR_CRYPT_TREE) return COLLECTOR_CRYPT_TREE_SHAPE;
    let shape = shapes.get(tree);
    if (!shape) {
      const account = await getAccount(tree);
      if (!account) throw new Error(`the tree ${tree} does not exist`);
      shape = treeShapeOf(account.data);
      shapes.set(tree, shape);
    }
    return shape;
  };
  const json = (value: unknown) =>
    JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  const failed = (error: unknown) => ({
    ok: false as const,
    error: error instanceof Error ? error.message : String(error),
    programError: programErrorName(error),
  });

  const simulated = async (transaction: Transaction): Promise<SimulateResult> => {
    const { value } = await rpc
      .simulateTransaction(getBase64EncodedWireTransaction(transaction), {
        encoding: "base64",
        commitment: "confirmed",
        sigVerify: false,
      })
      .send();
    if (!value.err) return { ok: true };
    return {
      ok: false,
      error: `simulation failed ${json(value.err)}`,
      programError: programErrorName({ logs: value.logs ?? [] }),
      failedProgram: failedProgramFromLogs(value.logs ?? []),
    };
  };

  const broadcast = async (
    signed: Transaction,
    lastValidBlockHeight: bigint,
    beforeBroadcast?: (pending: { signature: string; lastValidBlockHeight: bigint }) => Promise<void>,
  ): Promise<SendResult> => {
    let signature: Signature;
    let wire: ReturnType<typeof getBase64EncodedWireTransaction>;
    try {
      signature = getSignatureFromTransaction(signed);
      wire = getBase64EncodedWireTransaction(signed);
      if (options.dryRun) {
        const { value } = await rpc
          .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed", sigVerify: false })
          .send();
        const logs = value.logs ?? [];
        return {
          ok: false,
          error: `dry run, not sent: simulation ${value.err ? `failed ${json(value.err)}` : "succeeded"} (${value.unitsConsumed} compute units)`,
          programError: programErrorName({ logs }),
        };
      }
    } catch (error) {
      return failed(error);
    }
    await beforeBroadcast?.({ signature, lastValidBlockHeight });
    try {
      await rpc.sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" }).send();
    } catch (error) {
      const definitive = isSolanaError(
        error,
        SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
      );
      return definitive
        ? failed(error)
        : { ...failed(error), uncertain: { signature, lastValidBlockHeight } };
    }
    try {
      const deadline = Date.now() + confirmTimeoutMs;
      const waited = await waitForAttempt({ signature, lastValidBlockHeight }, justSent, {
        more: () => Date.now() < deadline,
        sleep: options.sleep,
      });
      const decided =
        waited.outcome === "landed" || (waited.outcome === "not-landed" && waited.why === "refused")
          ? waited
          : await resolveAttempt({ signature, lastValidBlockHeight }, sentEarlier);
      if (decided.outcome === "landed") return { ok: true, signature };
      if (decided.outcome === "not-landed" && decided.why === "refused") {
        return {
          ok: false,
          error: `${signature} failed: ${json(decided.err)}`,
          programError: programErrorName(decided.err),
        };
      }
      const error = `${signature} was not confirmed within ${confirmTimeoutMs} ms`;
      if (decided.outcome === "not-landed")
        return { ok: false, error: `${error}; it did not land before its blockhash expired` };
      return { ok: false, error, uncertain: { signature, lastValidBlockHeight } };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        uncertain: { signature, lastValidBlockHeight },
      };
    }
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
    getAccountSlice,

    async getLatestBlockhash() {
      return (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
    },

    listDrawnLoans() {
      return listLoans(new Uint8Array([LoanState.Drawn]));
    },

    listUndrawnCompressedLoans() {
      return listLoans(new Uint8Array([LoanState.Deposited, STANDARD_COMPRESSED]));
    },

    async exitOf(loan, loanNumber) {
      const signatures = await rpc
        .getSignaturesForAddress(loan, { limit: 10, commitment: "confirmed" })
        .send();
      const ok = signatures.filter((entry) => !entry.err);
      const txs = await Promise.all(
        ok.map((entry) =>
          rpc
            .getTransaction(entry.signature, {
              maxSupportedTransactionVersion: 0,
              encoding: "json",
              commitment: "confirmed",
            })
            .send(),
        ),
      );
      for (const [i, entry] of ok.entries()) {
        const exit = exitFromLogs(entry.signature, txs[i]?.meta?.logMessages ?? [], loanNumber);
        if (exit) return exit;
      }
      return null;
    },

    async findAttestedDraw(loan, attestorSignature) {
      const signatures = await rpc
        .getSignaturesForAddress(loan, { limit: 10, commitment: "confirmed" })
        .send();
      const ok = signatures.filter((entry) => !entry.err);
      const txs = await Promise.all(
        ok.map((entry) =>
          rpc
            .getTransaction(entry.signature, {
              maxSupportedTransactionVersion: 0,
              encoding: "json",
              commitment: "confirmed",
            })
            .send(),
        ),
      );
      return txs.some((tx) => tx?.transaction.signatures.includes(attestorSignature as never));
    },

    async getBalance(address) {
      return (await rpc.getBalance(address, { commitment: "confirmed" }).send()).value;
    },

    async signatureStatus(signature, lastValidBlockHeight) {
      const { outcome } = await resolveAttempt({ signature, lastValidBlockHeight }, sentEarlier);
      if (outcome === "landed") return "confirmed";
      return outcome === "not-landed" ? "failed" : "unknown";
    },

    async simulateTransaction(transaction) {
      try {
        return await simulated(transaction);
      } catch (error) {
        return failed(error);
      }
    },

    async compressedCard(card) {
      return (await fetchCompressedCard({ card, das, treeShape })) ?? null;
    },

    async lostCompressedCard(card, custody) {
      return (await fetchLostCompressedCard({ card, custody, das, treeShape })) ?? null;
    },

    async lookupTableFor(standard) {
      return ourTables[standard] ?? null;
    },

    sendTransaction({ transaction, lastValidBlockHeight, beforeBroadcast }) {
      return broadcast(transaction, lastValidBlockHeight, beforeBroadcast);
    },
  };
}
