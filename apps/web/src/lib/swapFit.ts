import { type SwapQuote, SwapRefused } from "./tokenSwap";
import { TransactionTooLarge } from "./txs";

/** The route caps (Jupiter's `maxAccounts`) tried, widest first, for a swap that shares one transaction with a Kasor step. */
export const SWAP_ROUTE_CAPS = [40, 30, 24] as const;

/** `beside`: what shares the transaction with the swap, as the refusal names it ("the Repay", "the seat"). */
export async function fitSwap(
  beside: string,
  deps: {
    quote: (maxAccounts: number) => Promise<SwapQuote>;
    build: (quote: SwapQuote) => Promise<Uint8Array>;
  },
): Promise<{ quote: SwapQuote; bytes: Uint8Array }> {
  const TOO_LARGE = `Its swap is too large to send with ${beside}. Pick another token.`;
  let tooLarge = false;
  let withoutTable: Error | undefined;
  for (const cap of SWAP_ROUTE_CAPS) {
    let quote: SwapQuote;
    try {
      quote = await deps.quote(cap);
    } catch (error) {
      if (tooLarge) throw new SwapRefused(withoutTable?.message ?? TOO_LARGE);
      throw error;
    }
    try {
      return { quote, bytes: await deps.build(quote) };
    } catch (error) {
      if (!(error instanceof TransactionTooLarge)) throw error;
      tooLarge = true;
      withoutTable = error.withoutTable;
    }
  }
  throw new SwapRefused(withoutTable?.message ?? TOO_LARGE);
}
