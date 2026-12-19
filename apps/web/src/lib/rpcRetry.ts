import { isSolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from "@solana/kit";

export const NETWORK_BUSY = "The Solana network is busy right now. Try again in a moment.";

export const CONNECTION_LOST = "Could not reach the network. Check your connection and try again.";

export const SEND_LOST = "We lost the connection. Check Your Cards before trying again.";

export const FUNDS_LOST =
  "We lost the connection. Your balance may have changed: check it before asking again.";

export const DECLINED = "You declined in your wallet.";

export const NO_PHONE_WALLET = "No Solana wallet app found on this phone.";

export const PHONE_WALLET_UNREACHABLE = "Could not reach your phone's wallet. Open it and try again.";

/** The wallet was asked to sign and its session ended with no answer: nothing was signed, so nothing was sent. */
export const PHONE_WALLET_CLOSED = "Your wallet closed before it answered, so nothing was sent. Try again.";

/** Any other failure inside a wallet's own library. Its text names sockets, codes and features, and stays in the console. */
export const WALLET_FAILED = "Your wallet could not finish that. Try again.";

export const ON_CHAIN_FAILURE =
  "The transaction failed on the Solana network, so nothing changed (a small fee may be taken).";

export class SendMaybeLanded extends Error {
  constructor(cause?: unknown) {
    super(SEND_LOST, { cause });
    this.name = "SendMaybeLanded";
  }
}

export const GENERIC_FAILURE = "Something went wrong. Try again in a moment.";

const BROWSER_FETCH_FAILURE =
  /^(failed to fetch|load failed|networkerror|fetch failed|network request failed)/i;

export function connectionLost(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (e instanceof TypeError && BROWSER_FETCH_FAILURE.test(e.message)) return true;
    if (e.name === "TimeoutError") return true;
  }
  return false;
}

const DECLINE_WORDS =
  /user (rejected|denied|declined|cancell?ed)|(request|transaction|signature) (was )?(rejected|declined|cancell?ed)|you declined/i;

/** Mobile Wallet Adapter's protocol codes for a wallet that refused to connect (-1) or to sign (-3). */
const PHONE_WALLET_REFUSED = new Set<unknown>([-1, -3]);

/**
 * Whether the Player closed or refused the wallet's prompt: the browser's AbortError, a wallet's code 4001 or its own words,
 * or the phone's wallet refusing (Mobile Wallet Adapter's protocol codes) or being closed before it answered.
 */
export function walletDeclined(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (e.name === "AbortError" || code === 4001 || DECLINE_WORDS.test(e.message)) return true;
    if (e.name === "SolanaMobileWalletAdapterProtocolError" && PHONE_WALLET_REFUSED.has(code)) return true;
    if (e.name === "SolanaMobileWalletAdapterError" && code === "ERROR_ASSOCIATION_CANCELLED") return true;
  }
  return false;
}

/** Mobile Wallet Adapter's words for a request left pending when the session ended. */
const NO_ANSWER = /before a response was received/;

export function phoneWalletFailureWords(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (e.name !== "SolanaMobileWalletAdapterError") continue;
    const code = (e as { code?: unknown }).code;
    if (code === "ERROR_ASSOCIATION_CANCELLED") return undefined;
    if (code === "ERROR_SESSION_CLOSED" && NO_ANSWER.test(e.message)) return PHONE_WALLET_CLOSED;
    return code === "ERROR_WALLET_NOT_FOUND" ? NO_PHONE_WALLET : PHONE_WALLET_UNREACHABLE;
  }
  return undefined;
}

/** An error thrown by a wallet's library, not by this app: Wallet Standard, a wallet adapter or Mobile Wallet Adapter. */
export function fromWalletLibrary(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++)
    if (/Wallet\w*Error$/.test(e.name)) return true;
  return false;
}

export function rpcTurnedAway(error: unknown): boolean {
  return isSolanaError(error, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR);
}

export const READ_RETRY_MS = [1000, 2000, 4000, 8000] as const;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withRetries<T>(
  read: () => Promise<T>,
  delays: readonly number[] = READ_RETRY_MS,
  wait: (ms: number) => Promise<void> = pause,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const delay = delays[attempt];
      if (delay === undefined) throw error;
      await wait(delay);
    }
  }
}
