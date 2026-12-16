// Called by our Worker for a Draw its Attestor signed (`server/referrals/bindAttested.ts`). The Worker answers 404 to a
// visitor who asks for any `/api/internal/` route, so only a server of ours reaches this one.
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { type AttestedDraw, bindDraw } from "@/server/referrals/bind";
import { referralStore } from "@/server/referrals/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (networkHides(NETWORK, "borrow")) return new Response(null, { status: 404 });
  const store = referralStore();
  if (!store) return new Response(null, { status: 404 });
  const input = (await request.json().catch(() => undefined)) as
    | { ref?: unknown; outcome?: AttestedDraw }
    | undefined;
  if (!input?.outcome?.transaction || !input.outcome.draw) return new Response(null, { status: 400 });
  bindDraw(store, { ref: input.ref, outcome: input.outcome });
  return new Response(null, { status: 204 });
}
