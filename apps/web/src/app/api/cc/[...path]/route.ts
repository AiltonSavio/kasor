// Collector Crypt's devnet API answers GET with `access-control-allow-origin: *` but sends no CORS headers on the
// preflight or the answer of its POST endpoints, so a browser cannot call them directly. This forwards the four POST
// endpoints the app needs, byte for byte, and nothing else.
import { CC_API } from "@/lib/config";

const ALLOWED = new Set([
  "generatePack",
  "submitTransaction",
  "openPack",
  "buyback",
  "buyback/available/bulk",
]);

export async function POST(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const endpoint = path.join("/");
  if (!ALLOWED.has(endpoint)) return Response.json({ error: "Not found" }, { status: 404 });
  const upstream = await fetch(`${CC_API}/api/${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: await request.text(),
    cache: "no-store",
  });
  return new Response(await upstream.text(), {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
  });
}
