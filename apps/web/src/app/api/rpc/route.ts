import { proxyRpc } from "@/server/rpcProxy";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return proxyRpc(request, { upstream: () => process.env.RPC_UPSTREAM_URL });
}

export function GET() {
  return Response.json({ error: "POST a JSON-RPC call." }, { status: 405, headers: { allow: "POST" } });
}
