import { attestorCapabilities } from "@/server/attestor";

export const dynamic = "force-dynamic";

/** What the borrow sheet may offer on this server. `email` is true only when an email store is configured. */
export async function GET() {
  return Response.json(await attestorCapabilities());
}
