import { isAddress } from "@solana/kit";
import { NETWORK } from "@/lib/config";
import { finishOf } from "@/lib/games/board";
import { gameResult, type ResultAnswer } from "@/lib/games/result";
import type { Leave, Reserve } from "@/lib/games/rooms";
import { boardStore } from "@/server/board";
import { createLimiter } from "@/server/limiter";
import { idPattern, tokenPattern, validReserve } from "@/server/rooms/ask";
import { fundedRooms, withPlay } from "@/server/rooms/funded";
import { roomMatching } from "@/server/rooms/runtime";
import { visitorAddress } from "@/server/visitor";
import { type WalletProof, walletProof } from "@/server/walletProof";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const bad = () => json({ error: "BadProof" }, 403);
const readLimit = createLimiter({ windowMs: 60000, max: 120 });
const challengeLimit = createLimiter({ windowMs: 60000, max: 30 });
const eventLimit = createLimiter({ windowMs: 60000, max: 30 });
let proving: { origin: string; proof: WalletProof } | undefined;
/** The challenges this server handed out, kept between the asking and the signing. */
function proofFor(origin: string) {
  const origins = (process.env.TOKEN_PACK_ORIGIN || origin).split(",").map((s) => new URL(s.trim()).origin);
  const key = origins.join();
  if (proving?.origin !== key)
    proving = { origin: key, proof: walletProof({ network: NETWORK, origins, now: Date.now }) };
  return proving.proof;
}
type Matching = NonNullable<ReturnType<typeof roomMatching>>;
type Action = ({ action: "reserve-room" } & Reserve) | ({ action: "leave-room" } & Leave);
function valid(input: Action) {
  if (!input || typeof input.mint !== "string" || !isAddress(input.mint)) return false;
  if (input.action === "leave-room") return typeof input.id === "string" && idPattern.test(input.id);
  return input.action === "reserve-room" && validReserve(input);
}

/** How a finished Battle ended, read from the chain. Nothing for a Mystery Pack Room, or while it cannot be read. */
const battleOf = async (id: string) =>
  (
    await fundedRooms()
      ?.play.view(id)
      .catch(() => undefined)
  )?.battle;
async function resultOf(matches: Matching, id: string, wallet?: string): Promise<ResultAnswer> {
  const { room } = matches.read(id);
  if (!room) return { error: "RoomMissing" };
  const board = boardStore();
  const game = board?.room(id);
  const finish = game && finishOf(game);
  if (!finish) return { error: "ResultPending" };
  const battle = game.kind === "battle" && !game.unwound ? await battleOf(id) : undefined;
  if (game.kind === "battle" && !game.unwound && !battle) return { error: "ResultPending" };
  const delta = board?.delta(id, game.kind);
  return { result: gameResult(room, game, finish, { delta, now: Date.now(), wallet, battle }) };
}

type Event = {
  event?: unknown;
  mint?: unknown;
  id?: unknown;
  secret?: unknown;
  wallet?: unknown;
  test?: unknown;
};
/** A page's own note that it was opened. It is unsigned, so it only ever adds to a count. */
function note(matches: Matching, { event, mint, id, secret, wallet, test }: Event) {
  if (event === "games" && typeof mint === "string" && isAddress(mint)) matches.visited(mint, test === true);
  if (event === "invite" && typeof id === "string" && typeof secret === "string" && tokenPattern.test(secret))
    matches.opened(
      { id, secret, wallet: typeof wallet === "string" && isAddress(wallet) ? wallet : undefined },
      test === true,
    );
}

async function route(request: Request) {
  if (NETWORK !== "devnet") return new Response(null, { status: 404 });
  const matches = roomMatching();
  if (!matches) return json({ open: false, error: "RoomsClosed" });
  if (request.method === "GET" && !readLimit.hit(visitorAddress(request)).ok)
    return json({ error: "TooManyRequests" }, 429);
  const url = new URL(request.url);
  if (request.method === "GET") {
    const q = url.searchParams,
      wallet = q.get("wallet") ?? undefined,
      mode = q.get("mode") === "battle" ? "battle" : "room";
    if (q.has("playing")) return json({ rooms: matches.playing(q.get("playing") ?? "") });
    if (q.has("result")) return json(await resultOf(matches, q.get("result") ?? "", wallet));
    if (q.has("again")) return json(await withPlay(await matches.again(q.get("again") ?? "", wallet)));
    if (q.has("id")) return json(await withPlay(await matches.inspect(q.get("id") ?? "", wallet)));
    if (q.has("pack")) return json(await withPlay(await matches.mine(q.get("pack") ?? "", wallet, mode)));
    return json({ open: true, battles: matches.battles() });
  }
  const body = await request.json().catch(() => null);
  if (body?.event !== undefined) {
    if (eventLimit.hit(visitorAddress(request)).ok) note(matches, body);
    return json({});
  }
  const proof = proofFor(url.origin);
  if (
    !body ||
    typeof body.wallet !== "string" ||
    !isAddress(body.wallet) ||
    typeof body.payload !== "string" ||
    body.payload.length > 2048
  )
    return bad();
  const { wallet, payload, message, signature } = body;
  let input: Action;
  try {
    input = JSON.parse(payload);
  } catch {
    return bad();
  }
  if (!valid(input)) return bad();
  // Where Entries are paid, the payment takes the Seat: a page from before that is told to look again.
  if (input.action === "reserve-room" && fundedRooms()) return json({ error: "RoomChanged" });
  const action = {
    wallet,
    payload,
    action: input.action,
    mint: input.mint,
    site: request.headers.get("origin"),
  };
  const exact = input.action === "leave-room" || input.kind === "invite" ? input.id : undefined;
  if (message === undefined && signature === undefined) {
    if (!challengeLimit.hit(visitorAddress(request)).ok) return json({ error: "TooManyRequests" }, 429);
    let id: string;
    if (input.action === "leave-room") {
      const seat = matches.leaveBinding({ ...input, wallet });
      if (!seat) return json({ error: "SeatChanged" });
      id = `${input.id}:${seat}`;
    } else {
      const proposal = await matches.propose({ ...input, wallet });
      if ("error" in proposal) return json(proposal);
      id = proposal.binding;
    }
    return json({ message: proof.challenge({ ...action, id }) });
  }
  if (typeof message !== "string" || message.length > 1024) return bad();
  // A public signature names the waiting room (if any) and a fresh fallback if it fills first.
  const id = message.split("\n")[5];
  if (!id || (exact && !id.startsWith(`${exact}:`))) return bad();
  const verified = await proof.verify({ ...action, id }, message, signature).catch(() => undefined);
  if (!verified) return bad();
  const [rooms, binding] = id.split(":");
  if (input.action === "leave-room") return json(matches.leave({ ...input, wallet, seat: binding }));
  const [first, fallback] = rooms.split("/");
  return json(
    await matches.reserve(
      { ...input, wallet },
      { generation: Number(binding), id: fallback ?? first, target: fallback || exact ? first : undefined },
    ),
  );
}

export { route as GET, route as POST };
