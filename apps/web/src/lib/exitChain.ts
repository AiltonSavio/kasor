import {
  buildExit,
  type CardStandard,
  dasOverHttp,
  type Exit,
  type ExitChain,
  type ExitRefusal,
  type ExitResult,
  failedProgramFromLogs,
  fetchCompressedCard,
  fetchLostCompressedCard,
  type LookupTables,
} from "@kasor/sdk";
import { type Address, getTransactionEncoder } from "@solana/kit";
import { fromBase64, rpc, sendAndConfirm, toBase64 } from "./chain";
import { RPC_URL } from "./config";
import { rememberExitReads } from "./exitReads";
import {
  loadCompressedLookupTable,
  loadLookupTables,
  loadPnftLookupTable,
  SETTLE_LOOKUP_TABLE,
} from "./lookupTable";
import { collectorCryptTreeShape } from "./standardTx";
import { TransactionTooLarge } from "./txs";

export const CANNOT_BE_MOVED =
  "This Card cannot be moved by the network right now, so nothing was signed. Try again later.";

export const COULD_NOT_CHECK =
  "We could not check this with the network right now, so nothing was signed. Try again in a moment.";

export const DETAILS_UNREADABLE =
  "We could not read this Card's details from the Solana network. Try again in a moment.";

export const POLICY_UNREADABLE =
  "We could not read what we need from Collector Crypt to give up this Card. Try again in a moment.";

export const MEMO_TOO_LONG =
  "Collector Crypt's price offer for this Card cannot be used, so it cannot be given up right now. Nothing was signed. Try again later.";

export const LOAN_CHANGED =
  "This Card's Loan changed since this screen read it, so nothing was signed. Go back and open it again.";

export const UNSUPPORTED_LOAN = "This Card's Loan cannot be handled by this version of the app.";

const OUR_TABLE: Record<CardStandard, () => Promise<LookupTables | null>> = {
  core: () => loadLookupTables([SETTLE_LOOKUP_TABLE]),
  pnft: () => loadPnftLookupTable(),
  legacy: () => loadPnftLookupTable(),
  compressed: () => loadCompressedLookupTable(),
};

/** The DAS API through the app's RPC: a compressed Card's leaf and proof, read fresh for every Exit. */
const das = () => dasOverHttp(RPC_URL);

export const browserExitChain: ExitChain = {
  async getAccount(address) {
    const { value } = await rpc
      .getAccountInfo(address, { commitment: "confirmed", encoding: "base64" })
      .send();
    return value ? { owner: value.owner, data: fromBase64(value.data[0]) } : null;
  },
  async getLatestBlockhash() {
    return (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
  },
  async simulateTransaction(transaction) {
    const bytes = new Uint8Array(getTransactionEncoder().encode(transaction));
    const { value } = await rpc
      .simulateTransaction(toBase64(bytes) as never, {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
      })
      .send();
    if (value.err === null) return { ok: true };
    return {
      ok: false,
      error: JSON.stringify(value.err),
      failedProgram: failedProgramFromLogs(value.logs ?? []),
    };
  },
  lookupTableFor: (standard) => OUR_TABLE[standard](),
  async compressedCard(card) {
    return (await fetchCompressedCard({ card, das: das(), treeShape: collectorCryptTreeShape })) ?? null;
  },
  async lostCompressedCard(card, custody) {
    return (
      (await fetchLostCompressedCard({ card, custody, das: das(), treeShape: collectorCryptTreeShape })) ??
      null
    );
  },
};

const kept = rememberExitReads(browserExitChain);

/** Reads ahead what a Player's Exit of this Card needs besides its Loan: a Core Reclaim then reads only the Loan and the blockhash. */
export const warmExit = (card: Address, standard: CardStandard): Promise<void> => kept.warm(card, standard);

/** Builds a Player's Exit; a refusal forgets the reads kept by `warmExit`, so a retry reads them fresh. */
export async function buildPlayerExit(exit: Exit): Promise<ExitResult> {
  const result = await buildExit(kept.chain, exit);
  if (!result.ok) kept.forget();
  return result;
}

/** Sends a signed Exit; a failure forgets the reads kept by `warmExit`, so a retry reads them fresh. */
export async function sendExit(signed: Uint8Array): Promise<string> {
  try {
    return await sendAndConfirm(signed);
  } catch (error) {
    kept.forget();
    throw error;
  }
}

/** Why our lookup table could not be loaded, when an Exit did not fit without it. */
export function tableErrorOf(refusal: ExitRefusal): Error | undefined {
  if (refusal.reason !== "does-not-fit" || refusal.lookupTable.state !== "unloadable") return undefined;
  return refusal.lookupTable.error instanceof Error ? refusal.lookupTable.error : undefined;
}

function playerWords(refusal: ExitRefusal): unknown {
  switch (refusal.reason) {
    case "loan-changed":
      return new Error(LOAN_CHANGED);
    case "card-unreadable":
      return new Error(DETAILS_UNREADABLE);
    case "unsupported-standard":
      return new Error(UNSUPPORTED_LOAN);
    case "policy-unreadable":
      return new Error(POLICY_UNREADABLE);
    case "memo-too-long":
      return new Error(MEMO_TOO_LONG);
    case "cannot-be-moved":
      return new Error(CANNOT_BE_MOVED);
    case "could-not-check":
      return refusal.reading === "simulation" ? new Error(COULD_NOT_CHECK) : refusal.cause;
    case "does-not-fit":
      return tableErrorOf(refusal) ?? new TransactionTooLarge();
    case "treasury-not-set":
      return new Error(refusal.detail);
  }
}

/** The bytes a wallet signs for a built Exit, or a throw with the Player's words for why it was not built. */
export function exitToSign(result: ExitResult): Uint8Array {
  if (!result.ok) throw playerWords(result);
  return new Uint8Array(getTransactionEncoder().encode(result.transaction));
}
