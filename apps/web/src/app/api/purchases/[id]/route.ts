import { packRoutes } from "@/server/purchases/packRoutes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return (await packRoutes()).byId((await params).id, request);
}
