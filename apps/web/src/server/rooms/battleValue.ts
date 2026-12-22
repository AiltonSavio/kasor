import { parseQuote, quoteProblem } from "@kasor/service";
import type { Address } from "@solana/kit";
import type { QuotePolicy } from "../packSplit/vaultValue";
import type { SignedPrice } from "./runner";

/**
 * The Vault's signed price for a Card, as the rooms program checks it: signed for this holder, and naming the Pack the Card
 * came from. When it runs out does not matter, because nobody is asked to pay it.
 */
export async function signedPrice({
  quote: raw,
  holder,
  card,
  memo,
  policy,
}: {
  quote: unknown;
  holder: Address;
  card: Address;
  memo: string;
  policy: QuotePolicy;
}): Promise<SignedPrice | undefined> {
  const parsed = parseQuote(raw);
  if ("error" in parsed) return;
  const { quote } = parsed;
  if (await quoteProblem(quote, { ...policy, custody: holder, card, now: 0 })) return;
  if (quote.memo !== `${memo}:buyback`)
    throw Object.assign(new Error(`The price names ${quote.memo}`), { name: "QuoteMemoMismatch" });
  return {
    card,
    holder,
    destination: quote.destinationOwner as Address,
    price: BigInt(quote.price),
    expiresAt: quote.expiresAt,
    quoteId: quote.quoteId,
    verification: quote.ed25519Instruction.data,
  };
}
