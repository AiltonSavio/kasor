import { isSolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from "@solana/kit";

/** What the Player reads when the Solana network turned a request away: never the RPC's own "HTTP error (429)". */
export const NETWORK_BUSY = "The Solana network is busy right now. Try again in a moment.";

/** What the Player reads when a request never arrived (the connection dropped): never the browser's own "Failed to fetch". */
export const CONNECTION_LOST = "Could not reach the network. Check your connection and try again.";

/** What the Player reads when a send's answer was lost: the transaction may have gone through, so Your Cards says first. */
export const SEND_LOST = "We lost the connection. Check Your Cards before trying again.";

/** The same for the funds buttons, where what may have changed is the balance. */
export const FUNDS_LOST =
  "We lost the connection. Your balance may have changed: check it before asking again.";

/** What the Player reads when the wallet's own prompt was closed or refused. */
export const DECLINED = "You declined in your wallet.";

/** What the Player reads when Mobile Wallet Adapter found no wallet app on the phone. */
export const NO_PHONE_WALLET = "No Solana wallet app found on this phone.";

/** What the Player reads when the phone's wallet app could not be reached: never the adapter's websocket and port. */
export const PHONE_WALLET_UNREACHABLE = "Could not reach your phone's wallet. Open it and try again.";

/** What the Player reads when the network ran a transaction and it failed: nothing changed but the fee. */
export const ON_CHAIN_FAILURE =
  "The transaction failed on the Solana network, so nothing changed (a small fee may be taken).";

/**
 * A send whose answer was lost after the transaction left for the network: it may or may not have landed. Only a failure
 * past that point says this; a connection that dropped before anything was signed is an ordinary "could not reach".
 */
export class SendMaybeLanded extends Error {
  constructor(cause?: unknown) {
    super(SEND_LOST, { cause });
    this.name = "SendMaybeLanded";
  }
}

/** What the Player reads for an error the app did not write (a platform or library error): the raw one goes to the console. */
export const GENERIC_FAILURE = "Something went wrong. Try again in a moment.";

const BROWSER_FETCH_FAILURE =
  /^(failed to fetch|load failed|networkerror|fetch failed|network request failed)/i;

/** Whether a request failed before any server answered: the browser's own TypeError, a timeout, or an error wrapping one. */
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

/**
 * What the Player reads when reaching the phone's wallet through Mobile Wallet Adapter failed: no wallet app on the phone,
 * or no session with it. Undefined for any other error, and for a session the Player closed (that one is declined).
 */
export function phoneWalletFailureWords(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (e.name !== "SolanaMobileWalletAdapterError") continue;
    const code = (e as { code?: unknown }).code;
    if (code === "ERROR_ASSOCIATION_CANCELLED") return undefined;
    return code === "ERROR_WALLET_NOT_FOUND" ? NO_PHONE_WALLET : PHONE_WALLET_UNREACHABLE;
  }
  return undefined;
}

/**
 * Whether the RPC turned the request away rather than answering it: any HTTP error status from the transport (429 for load,
 * a gateway's 5xx). The client already asked again several times before this reaches a screen.
 */
export function rpcTurnedAway(error: unknown): boolean {
  return isSolanaError(error, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR);
}

/** Waits between whole reads that failed, on top of the client's own retries of each request. */
export const READ_RETRY_MS = [1000, 2000, 4000, 8000] as const;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `read` again after each wait in `delays` while it throws; the last error is thrown. For reads only, never a send. */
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
