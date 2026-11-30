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

/** Whether the Player closed or refused the wallet's prompt: the browser's AbortError, a wallet's code 4001 or its own words. */
export function walletDeclined(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (e.name === "AbortError" || (e as { code?: unknown }).code === 4001 || DECLINE_WORDS.test(e.message)) {
      return true;
    }
  }
  return false;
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
