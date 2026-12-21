// What rooms and invitations lead to, for Kasor's operator (`scripts/rooms-report.ts`), read with CHECKOUT_RECORD_KEY.
// Only totals leave the server. The Worker answers 404 to a visitor who asks for any `/api/internal/` route.
import { measure } from "@/lib/games/measures";
import { operatorKeyRefusal } from "@/server/checkout/record";
import { roomMatching } from "@/server/rooms/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const refused = operatorKeyRefusal(request, process.env.CHECKOUT_RECORD_KEY);
  if (refused) return refused;
  const matches = roomMatching();
  if (!matches) return Response.json({ error: "Rooms are not open on this server." }, { status: 404 });
  const facts = matches.facts();
  const now = Date.now();
  return Response.json(
    { at: now, real: measure(facts, now), test: measure(facts, now, true) },
    { headers: { "cache-control": "no-store" } },
  );
}
