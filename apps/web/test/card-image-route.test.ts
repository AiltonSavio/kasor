import { describe, expect, it } from "vitest";
import { isAllowedCardImage } from "@/lib/rip3d/cardImage";
import { fetchCardImage } from "@/server/cardImage";

const OK = "https://dq63y5568o1bp.cloudfront.net/abc";

const image = (type = "image/webp", bytes = 10, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": type, ...headers } });

const calls = () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  return {
    seen,
    to: (answer: (url: string) => Response) =>
      (async (url: string, init?: RequestInit) => {
        seen.push({ url, init });
        return answer(url);
      }) as unknown as typeof fetch,
  };
};

describe("the Card image route refuses what it should", () => {
  it("serves an image from a listed host, with its type as received", async () => {
    const c = calls();
    const r = await fetchCardImage(OK, { fetch: c.to(() => image("image/webp")) });
    expect(r).toMatchObject({ ok: true, type: "image/webp" });
  });

  it("allows every host a token's logo comes from: two of the three refuse a canvas their pixels", () => {
    for (const host of ["coin-images.coingecko.com", "assets.coingecko.com", "assets.geckoterminal.com"])
      expect(isAllowedCardImage(`https://${host}/c0b9v4orkkxk9qwoc628cgk4b8cj`)).toBe(true);
  });

  it("refuses another host", async () => {
    const c = calls();
    const r = await fetchCardImage("https://evil.example/x.png", { fetch: c.to(() => image()) });
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(c.seen).toEqual([]);
  });

  it("refuses a look-alike host and any subdomain", () => {
    expect(isAllowedCardImage("https://cc_cdn.example.com/x")).toBe(false);
    expect(isAllowedCardImage("https://dq63y5568o1bp.cloudfront.net.evil.example/x")).toBe(false);
    expect(isAllowedCardImage("https://x.dq63y5568o1bp.cloudfront.net/x")).toBe(false);
    expect(isAllowedCardImage("https://x.arweave.net/x")).toBe(false);
  });

  it("allows the mainnet image host, found in the research data, and only exactly", () => {
    expect(
      isAllowedCardImage("https://d1xpxki1g4htqu.cloudfront.net/OZJYuoUVgxC4jPAoSAiX1fMNmJONQIW3J_fYqkpjpCg"),
    ).toBe(true);
    expect(isAllowedCardImage("https://x.d1xpxki1g4htqu.cloudfront.net/a")).toBe(false);
  });

  it("refuses http", async () => {
    const r = await fetchCardImage("http://dq63y5568o1bp.cloudfront.net/abc", {
      fetch: calls().to(() => image()),
    });
    expect(r).toMatchObject({ ok: false, status: 404 });
  });

  it("refuses a redirect off the list, and does not fetch it", async () => {
    const c = calls();
    const r = await fetchCardImage(OK, {
      fetch: c.to(
        () => new Response(null, { status: 302, headers: { location: "https://evil.example/x.png" } }),
      ),
    });
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(c.seen.map((s) => s.url)).toEqual([OK]);
  });

  it("follows a redirect that stays on the list, and stops after too many", async () => {
    const c = calls();
    const ok = await fetchCardImage(OK, {
      fetch: c.to((u) =>
        u === OK
          ? new Response(null, {
              status: 302,
              headers: { location: "https://nft-dev.collectorcrypt.com/img/1" },
            })
          : image(),
      ),
    });
    expect(ok.ok).toBe(true);
    const loop = await fetchCardImage(OK, {
      fetch: calls().to(() => new Response(null, { status: 302, headers: { location: OK } })),
    });
    expect(loop).toMatchObject({ ok: false, status: 404 });
  });

  it("refuses a type that is not png, jpeg or webp", async () => {
    for (const type of ["image/svg+xml", "text/html", "application/octet-stream", "image/gif"]) {
      const r = await fetchCardImage(OK, { fetch: calls().to(() => image(type)) });
      expect(r, type).toMatchObject({ ok: false, status: 415 });
    }
  });

  it("refuses a body over the cap, counting the bytes as they stream even when Content-Length lies", async () => {
    const r = await fetchCardImage(OK, {
      maxBytes: 100,
      fetch: calls().to(() => image("image/png", 500, { "content-length": "5" })),
    });
    expect(r).toMatchObject({ ok: false, status: 413 });
    const declared = await fetchCardImage(OK, {
      maxBytes: 100,
      fetch: calls().to(() => image("image/png", 500)),
    });
    expect(declared).toMatchObject({ ok: false, status: 413 });
  });

  it("sends nothing from the caller: a plain GET with no headers and no credentials", async () => {
    const c = calls();
    await fetchCardImage(OK, { fetch: c.to(() => image()) });
    expect(c.seen[0]?.init).toMatchObject({
      method: "GET",
      redirect: "manual",
      credentials: "omit",
      headers: {},
    });
  });

  it("reports an upstream that fails or times out as unavailable", async () => {
    const failing = (async () => {
      throw new Error("boom");
    }) as unknown as typeof fetch;
    expect(await fetchCardImage(OK, { fetch: failing })).toMatchObject({ ok: false, status: 502 });
  });
});

describe("the Card image route's own rules", () => {
  it("answers 429 with a retry-after once one address asks too often, and 404 for a host off the list", async () => {
    const { GET } = await import("@/app/api/card-image/route");
    const ask = (ip: string) =>
      GET(
        new Request("http://x/api/card-image?url=https%3A%2F%2Fevil.example%2Fx", {
          headers: { "x-forwarded-for": ip },
        }),
      );
    expect((await ask("9.9.9.9")).status).toBe(404);
    let last = 404;
    for (let i = 0; i < 70; i++) last = (await ask("9.9.9.9")).status;
    expect(last).toBe(429);
    expect((await ask("8.8.8.8")).status).toBe(404);
  });

  it("is a GET-only route", async () => {
    const mod = await import("@/app/api/card-image/route");
    expect(Object.keys(mod).filter((k) => ["POST", "PUT", "DELETE", "PATCH"].includes(k))).toEqual([]);
  });
});
