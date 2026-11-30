// What the server knows about a wallet's paid packs (ticket 61): the one still opening, and the Cards it delivered.
import { packRoutes } from "@/server/purchases/packRoutes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return (await packRoutes()).list(request);
}
