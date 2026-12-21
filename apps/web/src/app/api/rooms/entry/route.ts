import { isAddress } from "@solana/kit";
import { NETWORK } from "@/lib/config";
import { createLimiter } from "@/server/limiter";
import { fundedRooms } from "@/server/rooms/funded";
import { visitorAddress } from "@/server/visitor";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const limit = createLimiter({ windowMs: 60000, max: 30 });

/**
 * A Player's Entry, in two steps: `{ id, wallet }` answers the transaction to sign, and the same with `signed` sends
 * it. The Player's own signature is the proof of who is asking, so nothing else is signed.
 */
export async function POST(request: Request) {
  if (NETWORK !== "devnet") return new Response(null, { status: 404 });
  const lane = fundedRooms();
  if (!lane) return json({ error: "EntriesClosed" });
  if (!limit.hit(visitorAddress(request)).ok) return json({ error: "TooManyRequests" }, 429);
  const body = await request.json().catch(() => null);
  const { id, wallet, signed, leave } = body ?? {};
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{64}$/.test(id) ||
    typeof wallet !== "string" ||
    !isAddress(wallet) ||
    (signed !== undefined && (typeof signed !== "string" || signed.length > 2048))
  )
    return json({ error: "BadRequest" }, 400);
  return json(
    signed === undefined
      ? await lane.entries.issue(id, wallet, leave === true)
      : await lane.entries.submit(id, wallet, signed),
  );
}
