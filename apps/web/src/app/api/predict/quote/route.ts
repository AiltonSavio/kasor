import { parseQuoteQuery, quoteFor } from "@/server/predictQuote";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const query = parseQuoteQuery(new URL(request.url));
  if (!query) return Response.json({ available: false, reason: "bad-request" }, { status: 400 });
  return Response.json(await quoteFor(query, { owner: process.env.PREDICT_QUOTE_OWNER }));
}
