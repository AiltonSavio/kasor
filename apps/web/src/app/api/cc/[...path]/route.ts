// Collector Crypt's POST endpoints send no CORS headers, so a browser cannot call them directly. Sales, Quotes and the
// bulk price read are forwarded as they are. Pack purchases are not: the server reserves, checks and settles them itself
// (ticket 61, `server/purchases`), and `openPack` is no longer reachable from a browser.
import { packRoutes } from "@/server/purchases/packRoutes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return (await packRoutes()).cc(path.join("/"), request);
}
