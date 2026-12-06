import { packListResponse } from "@/server/packCatalogue";

export const dynamic = "force-dynamic";
/** On Cloudflare the Worker answers this before Next (`worker/index.ts`); this route answers on a lone server. */
export function GET() {
  return packListResponse();
}

// Older clients report a refused rip here. Only a verified upstream read changes the shared list.
export function POST() {
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
