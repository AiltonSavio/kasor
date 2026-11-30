// One Purchase by its id, in any state: how the tab that started it learns what happened (ticket 61).
import { packRoutes } from "@/server/purchases/packRoutes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return (await packRoutes()).byId((await params).id, request);
}
