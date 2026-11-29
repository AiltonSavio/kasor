import { after } from "next/server";
import { packPage, pullsPage } from "@/server/packCards";

export const dynamic = "force-dynamic";

/**
 * A page of the cards a pack holds (`?view=cards`, highest value first) or of its latest pulls (`?view=pulls`),
 * from Collector Crypt through a cache. `cursor` is the `nextCursor` of the page before.
 */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[a-z0-9_]{1,40}$/i.test(code)) return Response.json({ error: "Not found" }, { status: 404 });
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor") ?? undefined;
  if (cursor && !/^[\w=.|-]{1,200}$/.test(cursor))
    return Response.json({ error: "Bad cursor" }, { status: 400 });
  const page = await (url.searchParams.get("view") === "pulls" ? pullsPage : packPage)(code, cursor, {
    background: (work) => after(() => work),
  });
  // A page that could not be read is "not now", so the list offers Retry rather than showing itself empty and finished.
  if (!page)
    return Response.json({ error: "Not available now" }, { status: 503, headers: { "retry-after": "10" } });
  return Response.json(page);
}
