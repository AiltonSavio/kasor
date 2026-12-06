/** Only route handlers that explicitly opt in can populate the public edge cache. */
export const marketPath = (path: string) =>
  /^\/api\/pm\/markets(?:\/[1-9A-HJ-NP-Za-km-z]{32,44})?$/.test(path);
export function sharedPath(path: string) {
  return (
    marketPath(path) ||
    path === "/api/split/prices" ||
    /^\/api\/packs(?:\/[a-zA-Z0-9_]+)?$/.test(path) ||
    /^\/api\/pm\/markets\/[1-9A-HJ-NP-Za-km-z]{32,44}\/history$/.test(path) ||
    /^\/api\/cards\/[1-9A-HJ-NP-Za-km-z]{32,44}\/(data|picture)$/.test(path)
  );
}

export async function fromEdge(
  request: Request,
  read: () => Promise<Response>,
  cache: Cache,
  later: (work: Promise<unknown>) => void,
) {
  // Public JSON has no header variants. A request for RSC or a visitor-specific representation never fills this key.
  const key = new Request(request.url);
  const hit = await cache.match(key);
  if (hit) return hit;
  const answer = await read();
  const policy = answer.headers.get("cache-control") ?? "";
  if (
    answer.status === 200 &&
    /\bpublic\b/.test(policy) &&
    /\bs-maxage=[1-9]/.test(policy) &&
    answer.headers.get("content-type")?.startsWith("application/json") &&
    !answer.headers.has("set-cookie")
  ) {
    later(
      cache
        .put(key, answer.clone())
        .catch((error) => console.warn("Public cache write failed", String(error))),
    );
  }
  return answer;
}
