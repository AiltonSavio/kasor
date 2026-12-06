import { publicCatalogue } from "@/server/host";
import { buildCatalogue } from "@/server/packCatalogue";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!publicCatalogue()) return new Response(null, { status: 404 });
  return Response.json(await buildCatalogue(), { headers: { "cache-control": "no-store" } });
}
