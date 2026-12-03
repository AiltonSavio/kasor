import {
  buildSignedTransaction,
  decodeConfig,
  decodeLoan,
  failedProgramFromLogs,
  findConfigPda,
  findKasorPda,
  LoanState,
  TransactionTooLargeError,
  transactionSize,
} from "@kasor/sdk";
import type { Address, Transaction, TransactionSigner } from "@solana/kit";
import { decodeAddressLookupTable } from "@solana-program/address-lookup-table";
import { FailedTransactionMetadata, type LiteSVM } from "litesvm";
import type { BotChain, SendResult } from "../src/chain";
import { PACKET_LIMIT, programErrorName, TRANSACTION_TOO_LARGE } from "../src/chain";
import type { TableCluster } from "../src/pnft-table";

/** The compiled-transaction half of a chain over LiteSVM: one table for every Card standard, none when it is empty. */
export function svmTransactions(
  svm: LiteSVM,
  lookupTables: Record<Address, Address[]>,
  sends: { size: number }[] = [],
): Pick<BotChain, "simulateTransaction" | "lookupTableFor" | "sendTransaction"> {
  return {
    async simulateTransaction(transaction) {
      svm.withSigverify(false);
      const result = svm.simulateTransaction(transaction as never);
      svm.withSigverify(true);
      if (!(result instanceof FailedTransactionMetadata)) return { ok: true };
      const logs = result.meta().logs();
      return {
        ok: false,
        error: `${result.err()}`,
        programError: programErrorName({ logs }),
        failedProgram: failedProgramFromLogs(logs),
      };
    },
    async lookupTableFor() {
      return Object.keys(lookupTables).length > 0 ? lookupTables : null;
    },
    async sendTransaction({ transaction }: { transaction: Transaction }): Promise<SendResult> {
      sends.push({ size: transactionSize(transaction) });
      const result = svm.sendTransaction(transaction as never);
      svm.expireBlockhash();
      if (result instanceof FailedTransactionMetadata) {
        const logs = result.meta().logs();
        return {
          ok: false,
          error: `${result.err()}\n${logs.join("\n")}`,
          programError: programErrorName({ logs }),
        };
      }
      return { ok: true, signature: "litesvm" };
    },
  };
}

export function svmChain(
  svm: LiteSVM,
  lookupTables: Record<Address, Address[]>,
  sends: { size: number }[],
  card: Address,
): BotChain {
  return {
    async getConfig() {
      const [config] = await findConfigPda();
      return decodeConfig(svm.getAccount(config) as never).data;
    },
    async getLoan(a) {
      const account = svm.getAccount(a);
      return account.exists ? decodeLoan(account).data : null;
    },
    async getAccount(a) {
      const account = svm.getAccount(a);
      return account.exists
        ? { address: a, owner: account.programAddress, data: new Uint8Array(account.data) }
        : null;
    },
    async getLatestBlockhash() {
      return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n };
    },
    async listDrawnLoans() {
      const [loan] = await findKasorPda("loan", card);
      const account = svm.getAccount(loan);
      if (!account.exists) return [];
      const decoded = decodeLoan(account).data;
      return decoded.state === LoanState.Drawn ? [{ address: loan, loan: decoded }] : [];
    },
    async exitOf() {
      return null;
    },
    async findAttestedDraw() {
      return false;
    },
    async signatureStatus() {
      return "unknown";
    },
    async getBalance(a) {
      return svm.getBalance(a) ?? 0n;
    },
    async simulate({ feePayer, instructions }) {
      const transaction = await buildSignedTransaction({
        feePayer,
        instructions,
        blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
        lookupTables,
      });
      const result = svm.simulateTransaction(transaction);
      return result instanceof FailedTransactionMetadata
        ? { ok: false, error: `${result.err()}` }
        : { ok: true };
    },
    async send({ feePayer, instructions }): Promise<SendResult> {
      let transaction: Awaited<ReturnType<typeof buildSignedTransaction>>;
      try {
        transaction = await buildSignedTransaction({
          feePayer,
          instructions,
          blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
          lookupTables,
        });
      } catch (error) {
        if (!(error instanceof TransactionTooLargeError)) throw error;
        sends.push({ size: error.size });
        return { ok: false, error: `${error.size} bytes`, programError: TRANSACTION_TOO_LARGE };
      }
      const size = transactionSize(transaction);
      sends.push({ size });
      if (size > PACKET_LIMIT) {
        return { ok: false, error: `${size} bytes`, programError: TRANSACTION_TOO_LARGE };
      }
      const result = svm.sendTransaction(transaction);
      svm.expireBlockhash();
      if (result instanceof FailedTransactionMetadata) {
        const logs = result.meta().logs();
        return {
          ok: false,
          error: `${result.err()}\n${logs.join("\n")}`,
          programError: programErrorName({ logs }),
        };
      }
      return { ok: true, signature: "litesvm" };
    },
    ...svmTransactions(svm, lookupTables, sends),
  };
}

export function svmCluster(svm: LiteSVM, authority: TransactionSigner): TableCluster {
  return {
    recentSlot: async () => svm.getSlotHashes()[0].slot,
    async send(instructions) {
      const transaction = await buildSignedTransaction({
        feePayer: authority,
        instructions,
        blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
      });
      const result = svm.sendTransaction(transaction);
      svm.expireBlockhash();
      if (result instanceof FailedTransactionMetadata)
        throw new Error(`${result.err()}\n${result.meta().logs().join("\n")}`);
    },
    waitPast: async (slot) => svm.warpToSlot(slot + 2n),
    async read(table) {
      const account = svm.getAccount(table);
      if (!account.exists) return null;
      const { data } = decodeAddressLookupTable(account as never);
      return {
        addresses: [...data.addresses],
        authority: data.authority.__option === "Some" ? data.authority.value : null,
        deactivationSlot: data.deactivationSlot,
      };
    },
  };
}
