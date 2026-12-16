import { isAddress } from "@solana/kit";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { splitReads } from "@/server/packSplit/runtime";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ address: string }> }) {
  if (networkHides(NETWORK, "split")) return new Response(null, { status: 404 });
  const { address } = await params;
  if (!isAddress(address)) return Response.json({ error: "not an address" }, { status: 400 });
  const reads = splitReads();
  if (!reads) return Response.json({ error: "Pack Splits are not available." }, { status: 503 });
  const split = await reads.one(address);
  return split ? Response.json({ split }) : Response.json({ error: "no such split" }, { status: 404 });
}
