import { isAddress } from "@solana/kit";
import { NETWORK } from "@/lib/config";
import { createLimiter } from "@/server/limiter";
import { idPattern, validReserve } from "@/server/rooms/ask";
import { fundedRooms } from "@/server/rooms/funded";
import { visitorAddress } from "@/server/visitor";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const limit = createLimiter({ windowMs: 60000, max: 30 });

/**
 * A Player's Entry, in two steps. `{ wallet, start }` answers the one payment that takes a Seat, and
 * `{ wallet, draft, signed }` takes the Seat and sends it. `{ id, wallet, leave }`, then the same with `signed`, takes
 * an Entry back while nobody has joined. The Player's own signature is the proof of who is asking, so nothing else is
 * signed.
 */
export async function POST(request: Request) {
  if (NETWORK !== "devnet") return new Response(null, { status: 404 });
  const lane = fundedRooms();
  if (!lane) return json({ error: "EntriesClosed" });
  if (!limit.hit(visitorAddress(request)).ok) return json({ error: "TooManyRequests" }, 429);
  const body = await request.json().catch(() => null);
  const { id, wallet, signed, leave, start, draft, sale } = body ?? {};
  const bad = () => json({ error: "BadRequest" }, 400);
  if (
    typeof wallet !== "string" ||
    !isAddress(wallet) ||
    (sale !== undefined && (typeof sale !== "string" || !/^[0-9a-f]{64}$/.test(sale))) ||
    (signed !== undefined && (typeof signed !== "string" || signed.length > 2048))
  )
    return bad();
  if (start !== undefined) return validReserve(start) ? json(await lane.entries.start(wallet, start)) : bad();
  if (draft !== undefined)
    return typeof draft === "string" && draft.length <= 8192 && signed !== undefined
      ? json(await lane.entries.finish(wallet, draft, signed, sale))
      : bad();
  if (typeof id !== "string" || !idPattern.test(id)) return bad();
  return json(
    signed === undefined
      ? leave === true
        ? await lane.entries.issue(id, wallet, true)
        : { error: "NotReserved" }
      : await lane.entries.submit(id, wallet, signed),
  );
}
