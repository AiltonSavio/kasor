import { parseQuote, quoteProblem } from "@kasor/service";
import { type Address, address } from "@solana/kit";

type Quote = Extract<ReturnType<typeof parseQuote>, { quote: unknown }>["quote"];

/** A Card's insured value in cents and the signed Quote that proves it, kept so anyone can check the signature again. */
export type VaultValue = { cents: number; quote: Quote };

/** What the chain says a Quote must be signed for and by: the Config's program and mint, and its policy account's bytes. */
export type QuotePolicy = { ccProgram: Address; usdcMint: Address; policyData: Uint8Array | null };

/** What the Vault signs for a Card insured at `cents`, in USDC base units: its Pack's share of that, to the cent, half up. */
export const buybackPrice = (cents: number, buybackBps: number) =>
  ((BigInt(cents) * BigInt(buybackBps) + 5_000n) / 10_000n) * 10_000n;

/**
 * The insured value the Vault signed for a Card `holder` holds, or why there is none. A Quote states a price, which is the
 * insured value times the Pack's buyback share, rounded to the cent (half up). The value the pull stated counts only when it
 * gives that price: at a share under 100% the signature holds it to within a cent.
 */
export async function vaultValue(input: {
  quote: unknown;
  /** The address that holds the Card, which the Vault signs the Quote for. */
  holder: string;
  card: string;
  /** Collector Crypt's own `insuredValue` in dollars, from the answer that opened the Pack. It is not signed. */
  stated: number | undefined;
  buybackBps: number;
  policy: QuotePolicy;
  /** Unix seconds. */
  now: number;
}): Promise<VaultValue | { refused: string }> {
  const { stated, policy } = input;
  if (stated === undefined || !Number.isFinite(stated) || stated <= 0) return { refused: "no-stated-value" };
  const parsed = parseQuote(input.quote);
  if ("error" in parsed) return { refused: parsed.error };
  const { quote } = parsed;
  const problem = await quoteProblem(quote, {
    ...policy,
    custody: address(input.holder),
    card: address(input.card),
    now: input.now,
  });
  if (problem) return { refused: problem };
  const cents = Math.round(stated * 100);
  if (buybackPrice(cents, input.buybackBps) !== BigInt(quote.price)) return { refused: "price-differs" };
  return { cents, quote };
}
