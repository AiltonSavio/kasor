import type { Address } from "@solana/kit";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { UNREADABLE } from "../data/tokenVerdicts";
import { quoteSwap, type SwapQuote, SwapRefused, swapTransaction } from "../tokenSwap";
import { checkedInput, checkInputQuote } from "./payment";

/**
 * The steps of paying a Pack's gap with a held token that need no screen: what the sheet lists, what it asks a quote
 * for, and what a press of its swap button prepares before the wallet is asked. The sheet runs them, and so does the
 * purchase check (`scripts/purchase-check.ts`), which is how a fault here is found before a buyer finds it.
 */

/** The wallet's tokens as the sheet lists them: a token page offers its own token alone. */
export function listedTokens(report: VerdictsReport, onlyMint?: string): VerdictsReport {
  if (!onlyMint) return report;
  const tokens = report.tokens.filter((t) => t.mint === onlyMint);
  if (!tokens.length && (report.incomplete !== false || report.notListed !== 0))
    throw new SwapRefused(UNREADABLE);
  return { ...report, tokens };
}

/** What a swap of this token is quoted for: the gap, from what the wallet holds of it. */
export const quoteInput = (report: VerdictsReport, token: TokenVerdict) => ({
  inputMint: token.mint,
  spendable: BigInt(token.amount),
  short: BigInt(report.short),
  estimate: BigInt(token.spend ?? "0"),
});

/**
 * The swap a press hands to the wallet. A checkout's payment is checked again first (`check`), the wallet's tokens are
 * read again and the swap is quoted again; anything that stops it throws the words the buyer reads.
 */
export async function pressedSwap(
  shown: { report: VerdictsReport; token: TokenVerdict; quote: SwapQuote },
  wallet: Address,
  checkout?: {
    check: (due: bigint, short: bigint) => Promise<void>;
    tokens: () => Promise<VerdictsReport>;
  },
) {
  let quote = shown.quote;
  if (checkout) {
    await checkout.check(BigInt(shown.report.due), BigInt(shown.report.short));
    const report = await checkout.tokens();
    const mint = shown.token.mint;
    const token = checkedInput(shown.report, mint, report);
    quote = await quoteSwap(quoteInput(report, token));
    checkInputQuote({ report: shown.report, mint, quote: shown.quote }, report, quote);
  }
  return { quote, ...(await swapTransaction(quote, wallet)) };
}
