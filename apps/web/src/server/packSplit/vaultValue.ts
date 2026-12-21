import { parseQuote, quoteProblem } from "@kasor/service";
import { type Address, address } from "@solana/kit";

type Quote = Extract<ReturnType<typeof parseQuote>, { quote: unknown }>["quote"];

/** A Card's insured value in cents and the signed Quote that proves it, kept so anyone can check the signature again. */
export type VaultValue = { cents: number; quote: Quote };

/** What the chain says a Quote must be signed for and by: the Config's program and mint, and its policy account's bytes. */
export type QuoteChecks = { ccProgram: Address; usdcMint: Address; policyData: Uint8Array | null };

/**
 * The insured value the Vault signed for a Card a split holds, or why there is none. A Quote states a price, which is the
 * insured value times the Pack's buyback share, so the value the pull stated counts only when it gives exactly that price.
 */
export async function vaultValue(input: {
  quote: unknown;
  split: string;
  card: string;
  /** Collector Crypt's own `insuredValue` in dollars, from the answer that opened the Pack. It is not signed. */
  stated: number | undefined;
  buybackBps: number;
  checks: QuoteChecks;
  /** Unix seconds. */
  now: number;
}): Promise<VaultValue | { refused: string }> {
  const { stated, checks } = input;
  if (stated === undefined || !Number.isFinite(stated) || stated <= 0) return { refused: "no-stated-value" };
  const parsed = parseQuote(input.quote);
  if ("error" in parsed) return { refused: parsed.error };
  const { quote } = parsed;
  const problem = await quoteProblem(quote, {
    ...checks,
    custody: address(input.split),
    card: address(input.card),
    now: input.now,
  });
  if (problem) return { refused: problem };
  const cents = Math.round(stated * 100);
  // One cent is 10,000 USDC base units, which cancels the 10,000 basis points of a whole share.
  if (BigInt(cents) * BigInt(input.buybackBps) !== BigInt(quote.price)) return { refused: "price-differs" };
  return { cents, quote };
}
