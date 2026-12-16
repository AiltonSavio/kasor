import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { attestorCapabilities } from "@/server/attestor";

export const dynamic = "force-dynamic";

export async function GET() {
  if (networkHides(NETWORK, "borrow")) return new Response(null, { status: 404 });
  return Response.json(await attestorCapabilities());
}
