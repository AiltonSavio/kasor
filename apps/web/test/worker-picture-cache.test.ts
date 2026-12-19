import { describe, expect, it } from "vitest";
import { type Front, serve } from "../worker/entry";
import { keptPicture } from "../worker/pictureCache";

const MINT = "BRSxQRUaGswjLs7ewcH7uXj3r7SgmfKSSLLXyCKHZtUo";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const whole = () =>
  new Response(JPEG, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } });

/** Cloudflare's cache of one location, as the Cache API shows it: kept by the key's address. */
function edgeCache() {
  const kept = new Map<string, Response>();
  return {
    kept,
    cache: {
      async match(key: RequestInfo | URL) {
        return kept.get(new Request(key).url)?.clone();
      },
      async put(key: RequestInfo | URL, response: Response) {
        kept.set(new Request(key).url, new Response(await response.arrayBuffer(), response));
      },
    },
  };
}

/** A Worker whose app draws `answer` for every picture, counting the draws. */
function worker(answer: () => Response, network: Front["network"] = "mainnet", edge = edgeCache()) {
  const drawn: string[] = [];
  const pending: Promise<unknown>[] = [];
  const f: Front = {
    network,
    country: "BR",
    visitor: "203.0.113.7",
    app: async (request) => {
      drawn.push(new URL(request.url).pathname + new URL(request.url).search);
      return answer();
    },
    origin: async () => Response.json({ page: null }, { headers: { "x-kasor-origin": "commit" } }),
    mark: (response) => response,
    pictures: (request, read) =>
      keptPicture(request, read, edge.cache, (work) => pending.push(work), network),
  };
  const ask = async (path: string) => {
    const response = await serve(new Request(`https://kasor.app${path}`), f);
    await Promise.all(pending);
    return response;
  };
  return { ask, drawn, edge };
}

describe("a link preview's picture at the edge", () => {
  it.each([[`/tokens/${MINT}/share-image?v=0&pack=yu07w_orbit_500`]])(
    "draws %s once, then serves the kept copy without drawing it",
    async (path) => {
      const { ask, drawn } = worker(whole);
      const first = await ask(path);
      expect(first.status).toBe(200);
      expect(first.headers.get("x-kasor-cache")).toBe("miss");
      expect(new Uint8Array(await first.arrayBuffer())).toEqual(JPEG);

      const second = await ask(path);
      expect(second.status).toBe(200);
      expect(second.headers.get("x-kasor-cache")).toBe("hit");
      expect(second.headers.get("content-type")).toBe("image/jpeg");
      expect(new Uint8Array(await second.arrayBuffer())).toEqual(JPEG);
      expect(drawn).toHaveLength(1);
    },
  );

  it.each([
    ["a refusal", () => new Response(null, { status: 503, headers: { "cache-control": "no-store" } })],
    ["a missing page", () => new Response(null, { status: 404 })],
    [
      "a picture drawn without something it should have had",
      () => new Response(JPEG, { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } }),
    ],
    [
      "a page in place of a picture",
      () => new Response("<html></html>", { headers: { "content-type": "text/html" } }),
    ],
  ])("never keeps %s: the next ask draws again", async (_, answer) => {
    const { ask, drawn, edge } = worker(answer);
    const path = `/tokens/${MINT}/share-image?v=0`;
    await ask(path);
    await ask(path);
    expect(drawn).toHaveLength(2);
    expect(edge.kept.size).toBe(0);
  });

  it("draws a new picture for a new page revision", async () => {
    const { ask, drawn } = worker(whole);
    await ask(`/tokens/${MINT}/share-image?v=6&pack=yu07w_orbit_500`);
    const changed = await ask(`/tokens/${MINT}/share-image?v=7&pack=yu07w_orbit_500`);
    expect(changed.headers.get("x-kasor-cache")).toBe("miss");
    expect(drawn).toEqual([
      `/tokens/${MINT}/share-image?v=6&pack=yu07w_orbit_500`,
      `/tokens/${MINT}/share-image?v=7&pack=yu07w_orbit_500`,
    ]);
  });

  it("keeps each network's picture apart: kasor.app moves between Workers, the zone's cache does not", async () => {
    const edge = edgeCache();
    const path = `/tokens/${MINT}/share-image?v=0`;
    const devnet = worker(whole, "devnet", edge);
    const mainnet = worker(whole, "mainnet", edge);
    await devnet.ask(path);
    expect((await mainnet.ask(path)).headers.get("x-kasor-cache")).toBe("miss");
    expect(mainnet.drawn).toHaveLength(1);
  });

  it("does not keep the old shared links' picture: its address has no page revision, so an edit would not change it", async () => {
    const { ask, drawn, edge } = worker(whole);
    const path = `/token-pack/${"a".repeat(32)}/opengraph-image?pack=yu07w_orbit_500`;
    await ask(path);
    await ask(path);
    expect(drawn).toHaveLength(2);
    expect(edge.kept.size).toBe(0);
  });

  it("leaves the token page itself alone", async () => {
    const { ask, drawn, edge } = worker(
      () =>
        new Response("<html></html>", {
          headers: { "content-type": "text/html", "cache-control": "public, max-age=60" },
        }),
    );
    await ask(`/tokens/${MINT}`);
    await ask(`/tokens/${MINT}`);
    expect(drawn).toHaveLength(2);
    expect(edge.kept.size).toBe(0);
  });
});
