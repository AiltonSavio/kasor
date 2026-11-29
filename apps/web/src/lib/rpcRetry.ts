import { isSolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from "@solana/kit";

/** What the Player reads when the Solana network turned a request away: never the RPC's own "HTTP error (429)". */
export const NETWORK_BUSY = "The Solana network is busy right now. Try again in a moment.";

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
