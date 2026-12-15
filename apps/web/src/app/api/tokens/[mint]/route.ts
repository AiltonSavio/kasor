import { tokenPackApi } from "@/server/tokenPack/runtime";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ mint: string }> }) {
  return tokenPackApi.identity(request, (await params).mint);
}
