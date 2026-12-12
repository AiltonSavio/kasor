import { tokenPackApi } from "@/server/tokenPack/runtime";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return tokenPackApi.find(request);
}
