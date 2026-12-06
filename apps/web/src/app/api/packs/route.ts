import { edgeLifetimeSeconds } from "@/server/catalogueStore";
import { catalogue } from "@/server/packCatalogue";
import { publicJson } from "@/server/publicCache";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const list = await catalogue();
    if (list) return publicJson({ packs: list.packs }, edgeLifetimeSeconds(list, Date.now()));
  } catch (error) {
    console.warn("Pack catalogue could not be read", String(error));
  }
  return Response.json(
    { packs: [], error: "Collector Crypt's pack list could not be read." },
    { status: 503, headers: { "cache-control": "no-store", "retry-after": "2" } },
  );
}

// Older clients report a refused rip here. Only a verified upstream read changes the shared list.
export function POST() {
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
