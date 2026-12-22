import type { Address } from "@solana/kit";
import { GET, POST } from "@/app/api/rooms/route";
import type { Play, RoomResult } from "@/lib/games/rooms";
import type { Taking } from "@/server/rooms/matching";
import { fundedRecords, roomMatching } from "@/server/rooms/runtime";

function stores() {
  const matches = roomMatching();
  const records = fundedRecords();
  if (!matches || !records) throw new Error("Rooms are not set up");
  return { matches, records };
}
/** What the chain says of a room once a test has played it on from its Entries. */
export const playedOn = new Map<string, Partial<Play>>();
/** Where a room with these Entries stands, as the chain would say it. */
function playOf(id: string): Play | undefined {
  const { records } = stores();
  const game = records.game(id);
  if (!game || !records.started(id)) return;
  const joined = game.seats.length === 2;
  const stage = game.done ? "refunded" : joined ? "paying" : "joining";
  return {
    room: game.room,
    stage,
    entries: ["paid", joined ? "paid" : "due"],
    packs: [{ state: "unpaid" }, { state: "unpaid" }],
    receipts: [],
    ...playedOn.get(id),
  };
}
/** The rooms server with a chain where every signed Entry lands at once. */
export async function answerRooms(request: Request): Promise<Response> {
  if (new URL(request.url).pathname !== "/api/rooms/entry") {
    if (request.method === "POST") return POST(request);
    const answer = (await (await GET(request)).json()) as RoomResult;
    return Response.json({
      ...answer,
      paying: true,
      ...(answer.room ? { play: playOf(answer.room.id) } : {}),
    });
  }
  const { matches, records } = stores();
  const { wallet, start, draft, id, leave, signed } = await request.json();
  if (start) {
    const input = { ...start, wallet };
    const to = await matches.offer(input);
    if ("error" in to) return Response.json(to);
    const written = JSON.stringify({ input, to });
    return Response.json({ transaction: btoa(written), draft: written, id: to.id, secret: to.secret });
  }
  if (leave) {
    if (!signed) return Response.json({ transaction: btoa("leave") });
    records.finish(id);
    matches.release(id);
    return Response.json({ signature: "leave" });
  }
  const { input, to } = JSON.parse(draft) as { input: Parameters<typeof matches.take>[0]; to: Taking };
  const { room, error } = await matches.take(input, to);
  if (!room) return Response.json({ error });
  const seat = { player: input.wallet as Address, mint: input.mint };
  const second = to.kind === "join";
  if (second) records.seat(room.id, seat);
  const game = second
    ? records.game(room.id)
    : await records.begin(room.id, { terms: room.terms, seats: [seat] });
  if (!game) throw new Error("No game");
  records.issue(game.room, second ? 1 : 0, to.kind, "issued", 10);
  records.sign(game.room, second ? 1 : 0, to.kind, { signature: `${room.id}-${to.kind}`, wire: "wire" });
  return Response.json({ signature: "sent" });
}
