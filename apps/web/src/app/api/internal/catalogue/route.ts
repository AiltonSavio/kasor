import { buildCatalogue } from "@/server/packCatalogue";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await buildCatalogue(), { headers: { "cache-control": "no-store" } });
}
