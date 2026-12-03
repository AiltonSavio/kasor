import { STANDARD_LEGACY } from "./legacy";
import { STANDARD_CORE, STANDARD_PNFT } from "./pnft";

/** Which of the three kinds of asset a Card is. A Loan records it as a number and a Quote names it with a word. */
export type CardStandard = "core" | "pnft" | "legacy";

const BY_LOAN_NUMBER: Record<number, CardStandard> = {
  [STANDARD_CORE]: "core",
  [STANDARD_PNFT]: "pnft",
  [STANDARD_LEGACY]: "legacy",
};

/** The standard a Loan's `standard` number means; `undefined` for a number this SDK does not know. */
export function cardStandardOf(loanStandard: number): CardStandard | undefined {
  return BY_LOAN_NUMBER[loanStandard];
}

/**
 * What Collector Crypt's Quote API calls each standard in its `standard` field. A Legacy NFT is `nft`, as mainnet's API
 * answered for a wallet holding one on 2026-12-02 (`apps/service/test/real-legacy-quote.test.ts`); a Quote for a Legacy NFT
 * held by a program address has not been seen yet. The field is not covered by the Quote's signature, so it is only a
 * sanity check: change the word here when such a Quote shows another.
 */
const QUOTE_NAME: Record<CardStandard, string> = { core: "core", pnft: "pnft", legacy: "nft" };

export function quoteStandardName(standard: CardStandard): string {
  return QUOTE_NAME[standard];
}
