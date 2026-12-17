import { createLimiter, limitMessage } from "../limiter";
import { publicJson } from "../publicCache";
import { visitorAddress } from "../visitor";
import type { SocialStore } from "./store";

const limiter = createLimiter({ max: 240, windowMs: 60000 });
export function readPulls(request: Request, store: SocialStore | undefined) {
  const hit = limiter.hit(visitorAddress(request));
  if (!hit.ok)
    return Response.json(
      { error: limitMessage(hit.retryAfterSecs), code: "TOO_MANY" },
      { status: 429, headers: { "retry-after": String(hit.retryAfterSecs), "cache-control": "no-store" } },
    );
  const query = new URL(request.url).searchParams;
  const id = query.get("id");
  if (!store) return publicJson(id === null ? [] : null, 0);
  if (id !== null) {
    const pull = store.one(id);
    return publicJson(pull, pull ? 60 : 0);
  }
  const cursor = query.get("before");
  const parts = cursor === null ? null : /^(\d{1,16}),([\w-]{43})$/.exec(cursor);
  if (cursor !== null && (!parts || !Number.isSafeInteger(Number(parts[1]))))
    return Response.json(
      { error: "Invalid cursor." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  return publicJson(
    store.list(query.get("mint") ?? "", parts ? [Number(parts[1]), parts[2]] : [Number.MAX_SAFE_INTEGER, ""]),
    15,
  );
}
