import { type SwapQuote, SwapRefused } from "./tokenSwap";
import { TransactionTooLarge } from "./txs";

export const SWAP_REPAY_CAPS = [40, 30, 24] as const;

const TOO_LARGE = "Its swap is too large to send with the Repay. Pick another token.";

export async function fitSwapRepay(deps: {
  quote: (maxAccounts: number) => Promise<SwapQuote>;
  build: (quote: SwapQuote) => Promise<Uint8Array>;
}): Promise<{ quote: SwapQuote; bytes: Uint8Array }> {
  let tooLarge = false;
  let withoutTable: Error | undefined;
  for (const cap of SWAP_REPAY_CAPS) {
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
