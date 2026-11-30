// The browser that reserved a pack gives it up before the wallet signed (ticket 61).
import { packRoutes } from "@/server/purchases/packRoutes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return (await packRoutes()).cancel(request);
}
