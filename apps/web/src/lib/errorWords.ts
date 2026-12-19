import { isSolanaError } from "@solana/kit";
import { CcError } from "./cc";
import { NotSent } from "./chain";
import {
  CONNECTION_LOST,
  connectionLost,
  DECLINED,
  FUNDS_LOST,
  fromWalletLibrary,
  GENERIC_FAILURE,
  NETWORK_BUSY,
  phoneWalletFailureWords,
  rpcTurnedAway,
  SendMaybeLanded,
  WALLET_FAILED,
  walletDeclined,
} from "./rpcRetry";
import { SALES_PAUSED } from "./salePaused";

function foreignError(error: unknown): boolean {
  return (
    !(error instanceof Error) ||
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    error instanceof RangeError ||
    error instanceof ReferenceError ||
    (typeof DOMException !== "undefined" && error instanceof DOMException) ||
    isSolanaError(error)
  );
}

export const TOO_MANY = "Too many requests right now. Wait a moment and try again.";

export const COLLECTOR_TROUBLE = "The vault did not answer properly. Try again in a moment.";

const CC_DEVELOPER_STRING =
  /^(unexpected\b|(generatePack|submitTransaction|openPack|buyback)[\w/]*\s+(failed|returned no|response))/i;

/** The words for a failure this app can name; undefined for one it cannot (a thrown value, a browser or RPC error). */
export function knownErrorWords(error: unknown): string | undefined {
  if (error instanceof NotSent) return knownErrorWords(error.cause);
  if (error instanceof SendMaybeLanded) return error.message;
  if (walletDeclined(error)) return DECLINED;
  const phoneWords = phoneWalletFailureWords(error);
  if (phoneWords) return phoneWords;
  if (fromWalletLibrary(error)) {
    console.error(error);
    return WALLET_FAILED;
  }
  if (error instanceof CcError && error.machineEmpty) return "The pack machine is empty. Try again later.";
  if (rpcTurnedAway(error)) return NETWORK_BUSY;
  if (connectionLost(error)) return CONNECTION_LOST;
  if (error instanceof CcError && error.status === 429) return TOO_MANY;
  // Kasor's own refusal, passed back on the vault's route: its words are the ones to show.
  if (error instanceof CcError && error.code === "SALES_PAUSED") return SALES_PAUSED;
  if (error instanceof CcError && error.code === "WALLET_CHANGED") return error.message;
  if (error instanceof CcError && (CC_DEVELOPER_STRING.test(error.message) || error.fromCollectorCrypt)) {
    if (error.fromCollectorCrypt) console.error(error.message);
    return COLLECTOR_TROUBLE;
  }
  return foreignError(error) ? undefined : (error as Error).message;
}

export function describeError(error: unknown): string {
  const known = knownErrorWords(error);
  if (known !== undefined) return known;
  console.error(error);
  return GENERIC_FAILURE;
}

export function describeFundsError(error: unknown): string {
  return error instanceof SendMaybeLanded ? FUNDS_LOST : describeError(error);
}

export class SalePriceChanged extends Error {
  constructor(readonly offered: bigint) {
    super(
      "The vault's price for this Card has changed. Nothing was sold. Check the new price and try again.",
    );
    this.name = "SalePriceChanged";
  }
}
