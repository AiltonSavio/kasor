import { isAddress } from "@solana/kit";
import { splitReads } from "@/server/packSplit/runtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const player = new URL(request.url).searchParams.get("player");
  const reads = splitReads();
  if (!reads) return Response.json({ splits: [] }, { status: 503 });
  if (!player || !isAddress(player)) return Response.json({ error: "player is required" }, { status: 400 });
  return Response.json({ splits: await reads.mine(player) });
}
