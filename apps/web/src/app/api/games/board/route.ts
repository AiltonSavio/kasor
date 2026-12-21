import { NETWORK } from "@/lib/config";
import { board } from "@/lib/games/board";
import { boardStore } from "@/server/board";

export const dynamic = "force-dynamic";
export function GET() {
  if (NETWORK !== "devnet") return new Response(null, { status: 404 });
  const now = Date.now();
  const week = boardStore()?.week(now) ?? board([], NETWORK, now).week;
  return Response.json({ ...week, now }, { headers: { "cache-control": "no-store" } });
}
