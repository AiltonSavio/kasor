import { SwapBusy, type SwapQuote, SwapRefused } from "./tokenSwap";
import { TransactionTooLarge } from "./txs";

/** The route caps (Jupiter's `maxAccounts`) tried, widest first, for a swap that shares one transaction with a Kasor step. */
export const SWAP_ROUTE_CAPS = [40, 30, 24] as const;

/** No route of the caps tried shares the transaction. */
export class SwapTooLarge extends SwapRefused {
  constructor(message = "Its swap is too large to send in one transaction.") {
    super(message);
    this.name = "SwapTooLarge";
  }
}

/** `beside`: what shares the transaction with the swap, as the refusal names it ("the Repay", "the seat"). */
export async function fitSwap<C extends number | undefined = number>(
  beside: string,
  deps: {
    quote: (maxAccounts: C) => Promise<SwapQuote>;
    /** Throws `TransactionTooLarge` when the route does not fit. */
    build: (quote: SwapQuote) => Promise<Uint8Array>;
  },
  caps: readonly C[] = SWAP_ROUTE_CAPS as unknown as readonly C[],
): Promise<{ quote: SwapQuote; bytes: Uint8Array }> {
  const TOO_LARGE = `Its swap is too large to send with ${beside}. Pick another token.`;
  let tooLarge = false;
  let withoutTable: Error | undefined;
  for (const cap of caps) {
    let quote: SwapQuote;
    try {
      quote = await deps.quote(cap);
    } catch (error) {
      // A narrower cap with no route means no route fits; a busy or failed read says nothing about fit.
      if (tooLarge && error instanceof SwapRefused && !(error instanceof SwapBusy))
        throw new SwapTooLarge(withoutTable?.message ?? TOO_LARGE);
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
  throw new SwapTooLarge(withoutTable?.message ?? TOO_LARGE);
}
