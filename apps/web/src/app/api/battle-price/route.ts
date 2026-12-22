// Not under /api/rooms: the Worker passes that to the room server, and this has to answer while that server is down.
import { decodeRoom, KASOR_ROOMS_PROGRAM_ADDRESS } from "@kasor/sdk";
import { isAddress } from "@solana/kit";
import { fromBase64 } from "@/lib/base64";
import { NETWORK, serverRpcUrl } from "@/lib/config";
import { locateCard } from "@/lib/games/roomCards";
import { sharedLimiter } from "@/server/limiter";
import { battlePrice } from "@/server/rooms/battlePrice";
import { roomAccounts, roomRpc } from "@/server/rooms/chain";
import { roomVault } from "@/server/rooms/vault";
import { battleQuote } from "@/server/rooms/vaultQuote";
import { visitorAddress } from "@/server/visitor";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
/** One Player asks for two prices every few seconds, for a minute. */
const limit = sharedLimiter("battle-price", { windowMs: 60_000, max: 60 });

export async function POST(request: Request) {
  if (NETWORK !== "devnet") return new Response(null, { status: 404 });
  const { room, index } = (await request.json().catch(() => null)) ?? {};
  if (typeof room !== "string" || !isAddress(room) || (index !== 0 && index !== 1))
    return json({ error: "BadRequest" }, 400);
  if (!(await limit.hit(visitorAddress(request))).ok) return json({ error: "TooManyRequests" }, 429);
  const rpc = roomRpc(serverRpcUrl());
  const vault = roomVault();
  const answer = await battlePrice(room, index, {
    now: () => BigInt(Math.floor(Date.now() / 1000)),
    async room(at) {
      const [found] = await roomAccounts(rpc, [at], "confirmed");
      if (found?.owner !== KASOR_ROOMS_PROGRAM_ADDRESS) return;
      return decodeRoom(fromBase64(found.data[0]));
    },
    openPack: async (memo) => (await vault.openPack(memo)) || undefined,
    location: (card) => locateCard(rpc, card),
    cardQuote: (ask) => battleQuote(rpc, ask),
  });
  return json(answer);
}
