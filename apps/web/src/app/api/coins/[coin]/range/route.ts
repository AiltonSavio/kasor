import { coinRoutes } from "@/server/coinRoutes";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ coin: string }> }) {
  const { coin } = await params;
  return coinRoutes.range(request, coin);
}
