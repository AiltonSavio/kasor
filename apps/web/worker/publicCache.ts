import { publicPolicy, REFRESH_AT_HEADER, splitPriceLifetime } from "../src/server/publicCache";
import { afterAnswer } from "./afterAnswer";
/** Only route handlers that explicitly opt in can populate the public edge cache. */
export function sharedPath(path: string) {
  return (
    path === "/api/pulls" ||
    path === "/api/split/prices" ||
    path === "/api/coins/trending" ||
    path === "/api/tokens/claimed" ||
    /^\/api\/coins\/[1-9A-HJ-NP-Za-km-z]{32,44}\/range$/.test(path) ||
    /^\/api\/packs(?:\/[a-zA-Z0-9_]+)?$/.test(path) ||
    /^\/api\/cards\/[1-9A-HJ-NP-Za-km-z]{32,44}\/(data|picture)$/.test(path)
  );
}

export async function fromEdge(
  request: Request,
  read: () => Promise<Response>,
  cache: Pick<Cache, "match" | "put">,
  later: (work: Promise<unknown>) => void,
  network: "devnet" | "mainnet",
) {
  // Public JSON has no header variants. A request for RSC or a visitor-specific representation never fills this key.
  // The zone's cache outlives a move of kasor.app between the devnet and mainnet Workers, so the key names the network.
  const url = new URL(request.url);
  url.searchParams.set("kasor-network", network);
  const key = new Request(url);
  const hit = await cache.match(key);
  if (hit) {
    // Cache API hits can inherit the zone's four-hour browser TTL. Keep their edge TTL and Age.
    const seconds = /\bs-maxage=(\d+)/i.exec(hit.headers.get("cache-control") ?? "")?.[1];
    const response = new Response(hit.body, hit);
    response.headers.set("cache-control", publicPolicy(Number(seconds ?? 0)));
    // The timings belong to the request that filled the cache, not to this one.
    response.headers.delete("server-timing");
    if (Date.now() >= Number(hit.headers.get(REFRESH_AT_HEADER) ?? Number.POSITIVE_INFINITY))
      afterAnswer(later)(async () => {
        try {
          const fresh = await read();
          if (shareable(fresh)) await cache.put(key, fresh);
        } catch (error) {
          console.warn("Public cache refresh failed", String(error));
        }
      });
    return response;
  }
  let answer = await read();
  // The independently deployed split origin may predate cache headers.
  if (
    new URL(key.url).pathname === "/api/split/prices" &&
    answer.ok &&
    !answer.headers.has("cache-control") &&
    answer.headers.get("content-type")?.startsWith("application/json")
  ) {
    const prices = (await answer
      .clone()
      .json()
      .catch(() => undefined)) as Parameters<typeof splitPriceLifetime>[0];
    answer = new Response(answer.body, answer);
    answer.headers.set("cache-control", publicPolicy(splitPriceLifetime(prices)));
  }
  if (shareable(answer)) {
    later(
      cache
        .put(key, answer.clone())
        .catch((error) => console.warn("Public cache write failed", String(error))),
    );
  }
  return answer;
}

function shareable(answer: Response) {
  const policy = answer.headers.get("cache-control") ?? "";
  return (
    answer.status === 200 &&
    /\bpublic\b/.test(policy) &&
    /\bs-maxage=[1-9]/.test(policy) &&
    answer.headers.get("content-type")?.startsWith("application/json") === true &&
    !answer.headers.has("set-cookie")
  );
}
