// A Chain and BotChain over a LiteSVM, for the integration tests: sending the way the real one does, and measuring first.
import {
  buildSignedTransaction,
  decodeConfig,
  decodeLoan,
  findCardMarginPda,
  findConfigPda,
  LoanState,
  TransactionTooLargeError,
  transactionSize,
} from "@card-margin/sdk";
import type { Address, TransactionSigner } from "@solana/kit";
import { decodeAddressLookupTable } from "@solana-program/address-lookup-table";
import { FailedTransactionMetadata, type LiteSVM } from "litesvm";
import type { BotChain, SendResult } from "../src/chain";
import { PACKET_LIMIT, programErrorName, TRANSACTION_TOO_LARGE } from "../src/chain";
import type { TableCluster } from "../src/pnft-table";

/** The Chain and BotChain over a LiteSVM, sending the way the real one does and measuring first. */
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
      const [loan] = await findCardMarginPda("loan", card);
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
        // As the real chain: the SDK measures before signing, and a transaction that does not fit is a failed send.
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
  };
}

/** The cluster the table script talks to, backed by a LiteSVM. */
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
