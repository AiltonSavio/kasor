import { parseQuoteQuery, quoteFor } from "@/server/predictQuote";

export const dynamic = "force-dynamic";

/**
 * The bet's own figures before the Loan: GET ?marketId=&side=&amount=. Without PREDICT_QUOTE_OWNER (a public address, never a key)
 * it answers that no quote is available and the screen falls back. The answer never carries a transaction.
 */
export async function GET(request: Request) {
  const query = parseQuoteQuery(new URL(request.url));
  if (!query) return Response.json({ available: false, reason: "bad-request" }, { status: 400 });
  return Response.json(await quoteFor(query, { owner: process.env.PREDICT_QUOTE_OWNER }));
}
