import { isAddress } from "@solana/kit";
import { splitReads } from "@/server/packSplit/runtime";

export const dynamic = "force-dynamic";

/** One split: live from the chain, or its saved outcome once its account is closed. */
export async function GET(_request: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address)) return Response.json({ error: "not an address" }, { status: 400 });
  const reads = splitReads();
  if (!reads) return Response.json({ error: "Pack Splits are not available." }, { status: 503 });
  const split = await reads.one(address);
  return split ? Response.json({ split }) : Response.json({ error: "no such split" }, { status: 404 });
}
