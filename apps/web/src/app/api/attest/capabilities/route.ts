import { attestorCapabilities } from "@/server/attestor";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await attestorCapabilities());
}
