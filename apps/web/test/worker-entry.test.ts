import { describe, expect, it } from "vitest";
import { BLOCKED_SENTENCE, HIDE_HEADER } from "../src/server/country";
import { VISITOR_HEADER } from "../src/server/visitor";
import { type Front, serve } from "../worker/entry";

function front(over: Partial<Front> = {}) {
  const seen: { by: "app" | "origin"; request: Request }[] = [];
  const answer = (by: "app" | "origin") => async (request: Request) => {
    seen.push({ by, request });
    return new Response(`<html><body>${by}</body></html>`, { headers: { "content-type": "text/html" } });
  };
  const f: Front = {
    network: "devnet",
    country: "BR",
    visitor: "203.0.113.7",
    app: answer("app"),
    origin: answer("origin"),
    mark: (response, hide) =>
      new Response(response.body, {
        headers: { ...Object.fromEntries(response.headers), "x-marked": hide.join(" ") },
      }),
    ...over,
  };
  return { f, seen };
}
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`https://kasor.test${path}`, { headers });

describe("the Worker's front door", () => {
  it("refuses a United States request on the mainnet build: a page for a screen, JSON for an API", async () => {
    const { f, seen } = front({ network: "mainnet", country: "US" });
    const page = await serve(get("/"), f);
    expect(page.status).toBe(451);
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await page.text()).toContain(BLOCKED_SENTENCE);
    const api = await serve(get("/api/attest/capabilities"), f);
    expect(api.status).toBe(451);
    expect(await api.json()).toEqual({ error: BLOCKED_SENTENCE, code: "COUNTRY_BLOCKED" });
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(seen).toEqual([]);
  });

  it("serves the same United States request on the devnet build", async () => {
    const { f, seen } = front({ network: "devnet", country: "US" });
    const page = await serve(get("/"), f);
    expect(page.status).toBe(200);
    expect(seen.map((s) => s.by)).toEqual(["app"]);
  });

  it("refuses a request from a barred region of Ukraine, read from Cloudflare's region code", async () => {
    const { f, seen } = front({ network: "mainnet", country: "UA", region: "43" });
    const page = await serve(get("/"), f);
    expect(page.status).toBe(451);
    expect(await page.text()).toContain(BLOCKED_SENTENCE);
    expect(seen).toEqual([]);
    const kyiv = await serve(get("/"), front({ network: "mainnet", country: "UA", region: "30" }).f);
    expect(kyiv.status).toBe(200);
  });

  it.each(["CA", "GB"])("marks the page and request for perps restrictions in %s", async (country) => {
    const { f, seen } = front({ network: "mainnet", country });
    const page = await serve(get("/cards"), f);
    expect(page.headers.get("x-marked")).toBe("perps");
    expect(seen[0]?.request.headers.get(HIDE_HEADER)).toBe("perps");
  });

  it("marks only pages: an API answer goes out as the server gave it", async () => {
    const { f } = front({
      network: "mainnet",
      country: "CA",
      app: async () => Response.json({ ok: true }),
    });
    expect((await serve(get("/api/packs"), f)).headers.get("x-marked")).toBeNull();
  });

  it("names the visitor by Cloudflare's address and drops what the visitor claimed", async () => {
    const { f, seen } = front();
    await serve(
      get("/api/attest", { [VISITOR_HEADER]: "10.0.0.1", [HIDE_HEADER]: "x", "x-forwarded-for": "10.0.0.2" }),
      f,
    );
    expect(seen[0]?.request.headers.get(VISITOR_HEADER)).toBe("203.0.113.7");
    expect(seen[0]?.request.headers.get(HIDE_HEADER)).toBeNull();
    const { f: unnamed, seen: later } = front({ visitor: undefined });
    await serve(get("/api/attest", { [VISITOR_HEADER]: "10.0.0.1" }), unnamed);
    expect(later[0]?.request.headers.get(VISITOR_HEADER)).toBeNull();
  });

  it("passes the pack, Purchase, Pack Split and checkout routes to the server that owns their records", async () => {
    const { f, seen } = front();
    const originPaths = [
      "/api/games/board",
      "/api/cc/generatePack",
      "/api/purchases",
      "/api/purchases/12",
      "/api/purchases/cancel",
      "/api/split/open",
      "/api/rooms",
      "/api/rooms/status",
      "/api/split/list",
      "/api/checkout/sessions",
      "/api/checkout/sessions/0123/result",
    ];
    for (const path of originPaths) await serve(get(path), f);
    await serve(get("/api/packs"), f);
    await serve(get("/api/purchasesx"), f);
    await serve(get("/"), f);
    expect(seen.map((s) => s.by)).toEqual([...originPaths.map(() => "origin"), "app", "app", "app"]);
    expect(seen[0]?.request.headers.get(VISITOR_HEADER)).toBe("203.0.113.7");
  });

  it("has no route between our servers for a visitor, in any country", async () => {
    const { f, seen } = front();
    const answer = await serve(
      new Request("https://kasor.test/api/internal/referral-borrow", { method: "POST" }),
      f,
    );
    expect(answer.status).toBe(404);
    expect(seen).toEqual([]);
  });

  it("answers those routes itself when no such server is set", async () => {
    const { f, seen } = front({ origin: undefined });
    await serve(get("/api/purchases"), f);
    expect(seen.map((s) => s.by)).toEqual(["app"]);
  });

  it("says the packs are away when that server cannot be reached", async () => {
    const { f } = front({
      origin: async () => {
        throw new Error("tunnel down");
      },
    });
    const answer = await serve(get("/api/purchases"), f);
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({
      error: "Back in a moment. Please try again shortly.",
      code: "ORIGIN_UNREACHABLE",
    });
  });

  it("forwards every purchases request and forces no-store even when the origin marks it public", async () => {
    let shared = 0;
    const { f, seen } = front({
      origin: async (request) => {
        seen.push({ by: "origin", request });
        return Response.json({ purchases: [] }, { headers: { "cache-control": "public, s-maxage=60" } });
      },
      shared: async (_request, read) => {
        shared++;
        return read();
      },
    });
    const path = "/api/purchases";
    const answers = [await serve(get(path), f), await serve(get(path), f)];
    expect(answers.map((a) => a.status)).toEqual([200, 200]);
    expect(answers.map((a) => a.headers.get("cache-control"))).toEqual(["no-store", "no-store"]);
    expect(seen.map((s) => s.by)).toEqual(["origin", "origin"]);
    expect(shared).toBe(0);
  });
});

it("upgrades beta links before loading the demo wallet, preserving the selected token", async () => {
  const { f, seen } = front();
  const response = await serve(new Request("http://beta.kasor.app/?token=abc&pack=pokemon_25"), f);
  expect(response.status).toBe(308);
  expect(response.headers.get("location")).toBe("https://beta.kasor.app/?token=abc&pack=pokemon_25");
  expect(seen).toEqual([]);
});

it("checks beta Pack offers with the same stock and quote cache used at payment", async () => {
  const { f, seen } = front();
  for (const path of ["/api/tokens/abc/packs", "/api/checkout/sessions", "/api/tokens/abc"]) {
    await serve(new Request(`https://beta.kasor.app${path}`), f);
  }
  expect(seen.map((s) => s.by)).toEqual(["origin", "origin", "app"]);
});

it("serves the token pages at kasor.app as at the beta address", async () => {
  const { f, seen } = front();
  const upgraded = await serve(new Request("http://kasor.app/?token=abc"), f);
  expect(upgraded.status).toBe(308);
  expect(upgraded.headers.get("location")).toBe("https://kasor.app/?token=abc");
  for (const path of ["/api/tokens/abc/packs", "/api/tokens/abc"]) {
    await serve(new Request(`https://kasor.app${path}`), f);
  }
  expect(seen.map((s) => s.by)).toEqual(["origin", "app"]);
});

it("sends www.kasor.app to kasor.app, keeping the path and the query", async () => {
  const { f, seen } = front();
  const response = await serve(new Request("https://www.kasor.app/t/abc?pack=pokemon_25"), f);
  expect(response.status).toBe(308);
  expect(response.headers.get("location")).toBe("https://kasor.app/t/abc?pack=pokemon_25");
  expect(seen).toEqual([]);
});

it("gives a held buyer a retryable answer without turning normal Pack pauses into retries", async () => {
  for (const held of [true, false]) {
    const { f } = front({
      origin: async () =>
        Response.json(
          { code: "PACKS_PAUSED" },
          { status: 503, headers: { "x-kasor-origin": "commit", ...(held ? { "x-kasor-held": "1" } : {}) } },
        ),
    });
    const reply = await serve(get("/api/purchases"), f);
    expect(reply.status).toBe(503);
    expect((await reply.json()).code).toBe(held ? "ORIGIN_HELD" : "PACKS_PAUSED");
    if (held) expect(reply.headers.get("retry-after")).toBe("3");
  }
});

it.each([502, 503, 504, 530])(
  "maps an unmarked gateway %s but preserves an origin response",
  async (status) => {
    for (const marked of [true, false]) {
      const { f } = front({
        origin: async () =>
          new Response("upstream", { status, headers: marked ? { "x-kasor-origin": "commit" } : {} }),
      });
      const reply = await serve(get("/api/purchases"), f);
      if (marked) expect(await reply.text()).toBe("upstream");
      else {
        expect(reply.status).toBe(503);
        expect((await reply.json()).code).toBe("ORIGIN_UNREACHABLE");
      }
    }
  },
);

it("returns a held answer before rendering a shared token link or its preview", async () => {
  const id = "a".repeat(32);
  for (const path of [
    `/token-pack/${id}`,
    `/token-pack/${id}/opengraph-image`,
    `/tokens/${"1".repeat(32)}`,
    `/tokens/${"1".repeat(32)}/share-image`,
  ]) {
    const waits: number[] = [];
    const { f, seen } = front({
      origin: async () =>
        new Response(null, { status: 503, headers: { "x-kasor-origin": "commit", "x-kasor-held": "1" } }),
      wait: async (ms) => void waits.push(ms),
    });
    const reply = await serve(get(path), f);
    expect(reply.status).toBe(503);
    expect((await reply.json()).code).toBe("ORIGIN_HELD");
    expect(seen).toEqual([]);
    // A page waits out a deploy; a chat app's read of its picture is answered at once and asks again later.
    expect(waits).toEqual(/(share|opengraph)-image$/.test(path) ? [] : Array(39).fill(1000));
    expect(reply.headers.get("cache-control")).toBe("no-store");
  }
});

it.each(["held", "gone", "silent"])(
  "shows a token's page once the origin is back from a deploy (%s)",
  async (gap) => {
    let asked = 0;
    const { f, seen } = front({
      origin: async () => {
        if (++asked > 3) return Response.json(null, { headers: { "x-kasor-origin": "commit" } });
        if (gap === "silent") throw new Error("no tunnel");
        return new Response(null, {
          status: 503,
          headers: gap === "held" ? { "x-kasor-origin": "commit", "x-kasor-held": "1" } : {},
        });
      },
      wait: async () => {},
    });
    const reply = await serve(get(`/tokens/${"1".repeat(32)}`), f);
    expect(reply.status).toBe(200);
    expect(asked).toBe(4);
    expect(seen.map(({ by }) => by)).toEqual(["app"]);
  },
);

it("asks the origin once for a purchase request, however it answers", async () => {
  let asked = 0;
  const { f } = front({
    origin: async () => {
      asked++;
      return new Response(null, {
        status: 503,
        headers: { "x-kasor-origin": "commit", "x-kasor-held": "1" },
      });
    },
    wait: async () => {
      throw new Error("a purchase request must not wait in the Worker");
    },
  });
  const reply = await serve(new Request(get("/api/purchases"), { method: "POST", body: "{}" }), f);
  expect((await reply.json()).code).toBe("ORIGIN_HELD");
  expect(asked).toBe(1);
});

const mint = "So11111111111111111111111111111111111111112";
it.each([
  "",
  "pack=pokemon_25&ref=ana&source=button&session=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&details=1&x=a%2Bb&x=b",
])(
  "redirects a shared link before rendering and serves its destination in the Worker (%s)",
  async (query) => {
    const { f, seen } = front();
    const old = `/?token=${mint}${query && `&${query}`}`;
    const target = `https://kasor.test/tokens/${mint}${query && `?${query}`}`;
    for (const method of ["GET", "HEAD"]) {
      const answer = await serve(new Request(get(old), { method }), f);
      expect(answer.status).toBe(308);
      expect(answer.headers.get("location")).toBe(target);
    }
    expect(seen).toHaveLength(0);
    expect((await serve(new Request(target), f)).status).toBe(200);
    expect(seen.map(({ by, request }) => [by, request.url])).toEqual([
      ["origin", `http://origin/api/checkout/pages?mint=${mint}`],
      ["app", target],
    ]);
  },
);

it.each(["/api/card-image", "/api/tokens/image"])(
  "keeps cache-control on a 200 %s answer and forces no-store on failures",
  async (path) => {
    const ok = await serve(
      get(`${path}?mint=${mint}`),
      front({
        app: async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" },
          }),
      }).f,
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("public, max-age=86400");

    const failed = await serve(
      get(`${path}?mint=${mint}`),
      front({
        app: async () =>
          new Response("not found", { status: 404, headers: { "cache-control": "public, max-age=86400" } }),
      }).f,
    );
    expect(failed.status).toBe(404);
    expect(failed.headers.get("cache-control")).toBe("no-store");
  },
);

it("keeps the weekly board off the other network before forwarding", async () => {
  const { f, seen } = front({ network: "mainnet" });
  expect((await serve(get("/api/games/board"), f)).status).toBe(404);
  expect(seen).toEqual([]);
});
