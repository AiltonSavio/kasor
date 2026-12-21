import { randomBytes } from "node:crypto";
import { isAddress } from "@solana/kit";
import { NETWORK } from "@/lib/config";
import type { Leave, Reserve } from "@/lib/games/rooms";
import { CoinGeckoNoPrice } from "@/server/coingecko";
import { createLimiter } from "@/server/limiter";
import { catalogueToSellFrom } from "@/server/packCatalogue";
import { openMatching } from "@/server/rooms/matching";
import { readIdentity } from "@/server/tokenPack/read";
import { tokenCoinGecko } from "@/server/tokenPack/runtime";
import { visitorAddress } from "@/server/visitor";
import { walletProof } from "@/server/walletProof";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const bad = () => json({ error: "BadProof" }, 403);
const readLimit = createLimiter({ windowMs: 60000, max: 120 });
const challengeLimit = createLimiter({ windowMs: 60000, max: 30 });
function open(file: string, origin: string) {
  const now = Date.now;
  const origins = (process.env.TOKEN_PACK_ORIGIN || origin).split(",").map((s) => new URL(s.trim()).origin);
  const proof = walletProof({ network: NETWORK, origins, now });
  const matches = openMatching({
    file,
    network: NETWORK,
    now,
    randomBytes,
    identity: async (mint) => {
      const coingecko = tokenCoinGecko();
      if (!coingecko) throw new Error("Token identity unavailable");
      try {
        return Boolean(await readIdentity(mint, { coingecko }));
      } catch (error) {
        // Representation needs a listed token. Only the Packs set the entry price.
        if (error instanceof CoinGeckoNoPrice) return true;
        throw error;
      }
    },
    catalog: async () => {
      const list = await catalogueToSellFrom();
      if (!list || now() - list.at >= 60000) throw new Error("Pack list unavailable");
      return list.packs;
    },
  });
  return { file, matches, proof };
}
let current: ReturnType<typeof open> | undefined;
type Action = ({ action: "reserve-room" } & Reserve) | ({ action: "leave-room" } & Leave);
const idPattern = /^[0-9a-f]{64}$/;
const tokenPattern = /^[0-9a-f]{32}$/;
function valid(input: Action) {
  if (!input || typeof input.mint !== "string" || !isAddress(input.mint)) return false;
  if (input.action === "leave-room") return typeof input.id === "string" && idPattern.test(input.id);
  return (
    input.action === "reserve-room" &&
    typeof input.code === "string" &&
    typeof input.hash === "string" &&
    idPattern.test(input.hash) &&
    (input.kind === "public" ||
      input.kind === "private" ||
      (input.kind === "invite" &&
        typeof input.id === "string" &&
        idPattern.test(input.id) &&
        typeof input.secret === "string" &&
        tokenPattern.test(input.secret)))
  );
}

async function route(request: Request) {
  if (NETWORK !== "devnet") return new Response(null, { status: 404 });
  const file = process.env.ROOMS_DB_FILE;
  if (!file) return json({ open: false, error: "RoomsClosed" });
  if (request.method === "GET" && !readLimit.hit(visitorAddress(request)).ok)
    return json({ error: "TooManyRequests" }, 429);
  const url = new URL(request.url);
  if (!current || current.file !== file) current = open(file, url.origin);
  const { matches, proof } = current;
  if (request.method === "GET") {
    const q = url.searchParams,
      wallet = q.get("wallet") ?? undefined;
    if (q.has("id")) return json(await matches.inspect(q.get("id") ?? "", wallet));
    if (q.has("pack")) return json(await matches.mine(q.get("pack") ?? "", wallet));
    return json({ open: true });
  }
  const body = await request.json().catch(() => null);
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
