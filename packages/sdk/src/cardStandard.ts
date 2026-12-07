/**
 * `Loan.standard`: 0 is a Metaplex Core asset, 1 a programmable NFT, 2 a legacy Token Metadata NFT (token standard 0, an
 * SPL Token mint with no TokenRecord), 3 a compressed Card (a Bubblegum V2 leaf; the Loan's card is its asset id).
 */
export const STANDARD_CORE = 0;
export const STANDARD_PNFT = 1;
export const STANDARD_LEGACY = 2;
export const STANDARD_COMPRESSED = 3;

/** Which of the four kinds of asset a Card is. A Loan records it as a number and a Quote names it with a word. */
export type CardStandard = "core" | "pnft" | "legacy" | "compressed";

const BY_LOAN_NUMBER: Record<number, CardStandard> = {
  [STANDARD_CORE]: "core",
  [STANDARD_PNFT]: "pnft",
  [STANDARD_LEGACY]: "legacy",
  [STANDARD_COMPRESSED]: "compressed",
};

/** The standard a Loan's `standard` number means; `undefined` for a number this SDK does not know. */
export function cardStandardOf(loanStandard: number): CardStandard | undefined {
  return BY_LOAN_NUMBER[loanStandard];
}

/**
 * What Collector Crypt's Quote API calls each standard in its `standard` field. A Legacy NFT is `nft`, as mainnet's API
 * answered for a wallet holding one on 2026-12-02 (`apps/service/test/real-legacy-quote.test.ts`); a Quote for a Legacy NFT
 * held by a program address has not been seen yet. A compressed Card is `cnft-core`, as devnet's API answered for a
 * wallet holding one on 2026-12-01; not seen yet for a program holder either. The field is not covered by the Quote's
 * signature, so it is only a sanity check: change the word here when such a Quote shows another.
 */
const QUOTE_NAME: Record<CardStandard, string> = {
  core: "core",
  pnft: "pnft",
  legacy: "nft",
  compressed: "cnft-core",
};

export function quoteStandardName(standard: CardStandard): string {
  return QUOTE_NAME[standard];
}
