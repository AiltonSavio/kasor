/** A token page's link preview picture. The old `/token-pack/<id>/opengraph-image` address names no revision: not kept. */
export const picturePath = (path: string) => /^\/tokens\/[^/]+\/share-image\/?$/.test(path);

/** Says whether an answer came from the kept copy or was drawn for this request. */
export const PICTURE_CACHE_HEADER = "x-kasor-cache";

/**
 * A link preview's picture from Cloudflare's cache of this location, drawn only when none is kept. The key is the
 * picture's full address, which names the page's revision and the Pack, so a changed page is a new picture. Only a
 * whole picture is kept, for as long as its own `cache-control` says; a refusal or a picture drawn without something it
 * should have had is never kept, so the next ask draws it again.
 */
export async function keptPicture(
  request: Request,
  read: () => Promise<Response>,
  cache: Pick<Cache, "match" | "put">,
  later: (work: Promise<unknown>) => void,
  network: "devnet" | "mainnet",
): Promise<Response> {
  // The zone's cache outlives a move of kasor.app between the devnet and mainnet Workers, so the key names the network.
  const url = new URL(request.url);
  url.searchParams.set("kasor-network", network);
  const key = new Request(url);
  const hit = await cache.match(key);
  if (hit) return marked(hit, "hit");
  const answer = await read();
  if (keepable(answer)) {
    later(
      cache
        .put(key, answer.clone())
        .catch((error) => console.warn("Picture cache write failed", String(error))),
    );
  }
  return marked(answer, "miss");
}

function keepable(answer: Response) {
  const policy = answer.headers.get("cache-control") ?? "";
  return (
    answer.status === 200 &&
    answer.headers.get("content-type")?.startsWith("image/") === true &&
    /\bpublic\b/.test(policy) &&
    /\bmax-age=[1-9]/.test(policy) &&
    !/\b(?:no-store|private)\b/.test(policy) &&
    !answer.headers.has("set-cookie")
  );
}

function marked(answer: Response, state: "hit" | "miss") {
  const response = new Response(answer.body, answer);
  response.headers.set(PICTURE_CACHE_HEADER, state);
  return response;
}
