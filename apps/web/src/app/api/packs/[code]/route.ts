import { packContents } from "@/server/packCards";

export const dynamic = "force-dynamic";

/** The cards a pack holds (highest value first) and its latest pulls, from Collector Crypt. */
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[a-z0-9_]{1,40}$/i.test(code)) return Response.json({ error: "Not found" }, { status: 404 });
  const { cards, pulls } = await packContents(code);
  return Response.json({ cards, pulls });
}
