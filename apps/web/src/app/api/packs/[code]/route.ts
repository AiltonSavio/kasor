import { after } from "next/server";
import { packPage, pullsPage } from "@/server/packCards";
import { publicJson } from "@/server/publicCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[a-z0-9_]{1,40}$/i.test(code))
    return Response.json({ error: "Not found" }, { status: 404, headers: { "cache-control": "no-store" } });
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor") ?? undefined;
  if (cursor && !/^[\w=.|-]{1,200}$/.test(cursor))
    return Response.json({ error: "Bad cursor" }, { status: 400, headers: { "cache-control": "no-store" } });
  let freshFor = 60;
  const page = await (url.searchParams.get("view") === "pulls" ? pullsPage : packPage)(code, cursor, {
    onFreshFor: (seconds) => {
      freshFor = Math.min(60, seconds);
    },
    background: (work) => after(() => work),
  });
  if (!page)
    return Response.json(
      { error: "Not available now" },
      { status: 503, headers: { "retry-after": "10", "cache-control": "no-store" } },
    );
  return publicJson(page, freshFor, Date.now() + Math.floor(freshFor * 500));
}
