import type { Address } from "@solana/kit";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { UNREADABLE } from "../data/tokenVerdicts";
import { quoteSwap, type SwapQuote, SwapRefused, swapTransaction } from "../tokenSwap";
import { BALANCE_CHANGED, checkSwapCovers, freshQuoteStep, payableInput } from "./payment";

/**
 * The steps of paying a Pack's gap with a held token that need no screen: what the sheet lists, what it asks a quote
 * for, what a press of its swap button prepares before the wallet is asked, and what is checked once the wallet has
 * signed. The sheet runs them, and so does the purchase check (`scripts/purchase-check.ts`), which is how a fault here
 * is found before a buyer finds it.
 */

/** The wallet's tokens as the sheet lists them: a token page offers its own token alone. */
export function listedTokens(report: VerdictsReport, onlyMint?: string): VerdictsReport {
  if (!onlyMint) return report;
  const tokens = report.tokens.filter((t) => t.mint === onlyMint);
  if (!tokens.length && (report.incomplete !== false || report.notListed !== 0))
    throw new SwapRefused(UNREADABLE);
  return { ...report, tokens };
}

/** What a swap of this token is quoted for when it is picked: the gap, from what the wallet holds of it. */
export const quoteInput = (report: VerdictsReport, token: TokenVerdict) => ({
  inputMint: token.mint,
  spendable: BigInt(token.amount),
  short: BigInt(report.short),
  estimate: BigInt(token.spend ?? "0"),
});

/** A Pack's checkout behind the sheet: `check` answers the USDC that goes toward the Pack now, or throws. */
export type InputCheckout = {
  check: (due: bigint) => Promise<bigint>;
  /** The wallet's tokens, read again. */
  tokens: () => Promise<VerdictsReport>;
};

type Built = Awaited<ReturnType<typeof swapTransaction>>;
export type Pressed =
  /** The swap goes to the wallet. `receiveMin` is the least it pays, where a checkout stands behind it. */
  | { step: "wallet"; swap: Built & { receiveMin?: bigint } }
  /** The fresh quote is far enough from the one shown to be shown first. */
  | { step: "review"; token: TokenVerdict; quote: SwapQuote };

/**
 * What a press of the swap button comes to before the wallet is asked. A checkout's payment is checked again first,
 * the wallet's tokens are read again and the swap is quoted again for the gap as it is now; anything that stops it
 * throws the words the buyer reads.
 */
export async function pressedSwap(
  shown: { report: VerdictsReport; token: TokenVerdict; quote: SwapQuote },
  wallet: Address,
  checkout?: InputCheckout,
): Promise<Pressed> {
  if (!checkout) return { step: "wallet", swap: await swapTransaction(shown.quote, wallet) };
  const due = BigInt(shown.report.due);
  // The gap is the Pack's price less the USDC that goes toward it now, whatever the sheet showed.
  const need = due - (await checkout.check(due));
  // A sheet opened for a gap lists tokens against that gap: one that must now pay the whole Pack is opened again.
  if (need === due && BigInt(shown.report.short) < due) throw new Error(BALANCE_CHANGED);
  const read = await checkout.tokens();
  const token = payableInput(shown.report, shown.token.mint, read);
  const sizedFor = BigInt(read.short);
  if (sizedFor <= 0n) throw new Error(BALANCE_CHANGED);
  const held = BigInt(token.amount);
  const quote = await quoteSwap({
    inputMint: token.mint,
    spendable: held,
    short: need,
    estimate: (BigInt(token.spend ?? "0") * need) / sizedFor,
  });
  if (freshQuoteStep(shown.quote, quote, { need, held }) === "review")
    return { step: "review", token, quote };
  const built = await swapTransaction(quote, wallet);
  return { step: "wallet", swap: { ...built, receiveMin: quote.receiveMin } };
}

/**
 * Asked once the wallet has signed a checkout's swap: her USDC may have moved while the wallet was asked, and the swap
 * is sent only while it still pays for the Pack.
 */
export async function signedSwapPays(
  due: bigint,
  checkout: Pick<InputCheckout, "check">,
  receiveMin: bigint,
) {
  checkSwapCovers(due, await checkout.check(due), receiveMin);
}
