import { describe, expect, it } from "vitest";
import { createLimiter } from "@/server/limiter";
import {
  createTokenImageRoute,
  createTokenMetadataReader,
  isSafeTokenImageUrl,
  metadataNames,
  parseAssetTokenMetadata,
} from "@/server/tokenMetadata";

const GREED = "B8iB88kKJvwjba3fAqFA6dX4WTLRHvguJw7HCKCpump";

const png = (bytes = 12, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": "image/png", ...headers },
  });

describe("on-chain token metadata parser", () => {
  it("reads Token-2022 and Metaplex fields from a DAS getAsset response", () => {
    expect(
      parseAssetTokenMetadata({
        content: {
          metadata: { name: "  Pot Of Greed\0 ", symbol: "GREED" },
          links: { image: "https://ipfs.io/ipfs/QmGreed" },
        },
      }),
    ).toEqual({
      name: "Pot Of Greed",
      symbol: "GREED",
      imageUrl: "https://ipfs.io/ipfs/QmGreed",
    });

    expect(
      parseAssetTokenMetadata({
        content: {
          metadata: { name: "Only Name" },
          files: [{ uri: "https://arweave.net/abc", mime: "image/webp" }],
        },
        token_info: { symbol: "ONLY" },
      }),
    ).toEqual({
      name: "Only Name",
      symbol: "ONLY",
      imageUrl: "https://arweave.net/abc",
    });
  });

  it("drops unsafe image URLs including data URIs, http, credentials, custom ports, localhost and IP literals", () => {
    for (const bad of [
      "data:image/png;base64,iVBORw0KGgo=",
      "http://ipfs.io/ipfs/Qm1",
      "https://user:pass@ipfs.io/ipfs/Qm1",
      "https://ipfs.io:8443/ipfs/Qm1",
      "https://localhost/a.png",
      "https://localhost./a.png",
      "https://service.internal/a.png",
      "https://foo.internal./a.png",
      "https://service.local./a.png",
      "https://kasor.app/a.png",
      "https://beta.kasor.app/a.png",
      "https://kasor.app./a.png",
      "https://beta.kasor.app./a.png",
      "https://127.0.0.1/a.png",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/a.png",
      "https://0x7f000001/a.png",
    ]) {
      expect(isSafeTokenImageUrl(bad), bad).toBe(false);
    }
    expect(
      parseAssetTokenMetadata({
        content: { metadata: { name: "Safe" }, links: { image: "data:image/png;base64,AAAA" } },
      }),
    ).toEqual({
      name: "Safe",
    });
  });

  it("maps metadata image URLs to Kasor's bounded same-origin route", () => {
    expect(
      metadataNames(GREED, {
        name: "Pot Of Greed",
        symbol: "GREED",
        imageUrl: "https://ipfs.io/ipfs/QmGreed",
      }),
    ).toEqual({
      mint: GREED,
      name: "Pot Of Greed",
      symbol: "GREED",
      image: `/api/tokens/image?mint=${GREED}`,
    });
  });
});

describe("on-chain token metadata reader", () => {
  it("caches found and missing reads and returns undefined on RPC errors", async () => {
    let calls = 0;
    let now = 1_000;
    const reader = createTokenMetadataReader({
      now: () => now,
      rpc: (async () => {
        calls++;
        if (calls === 1) return { content: { metadata: { name: "Pot Of Greed", symbol: "GREED" } } };
        throw new Error("rpc down");
      }) as never,
    });
    expect(await reader.read(GREED)).toEqual({ name: "Pot Of Greed", symbol: "GREED" });
    expect(await reader.read(GREED)).toEqual({ name: "Pot Of Greed", symbol: "GREED" });
    expect(calls).toBe(1);
    const other = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    expect(await reader.read(other)).toBeUndefined();
    expect(await reader.read(other)).toBeUndefined();
    expect(calls).toBe(2);
    now += 61_000;
    await reader.read(other);
    expect(calls).toBe(3);
  });

  it("aborts a stalled getAsset call with its own timeout signal instead of waiting for jsonRpc's 20 s", async () => {
    let aborted = false;
    const reader = createTokenMetadataReader({
      timeoutMs: 25,
      rpc: async (_method, _params, signal) => {
        expect(signal).toBeInstanceOf(AbortSignal);
        return await new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            aborted = true;
            reject(signal.reason ?? new Error("aborted"));
          });
        });
      },
    });
    expect(await reader.read(GREED)).toBeUndefined();
    expect(aborted).toBe(true);
  });
});

describe("GET /api/tokens/image", () => {
  const ask = (mint: string, ip = "1.2.3.4") =>
    new Request(`https://kasor.test/api/tokens/image?mint=${encodeURIComponent(mint)}`, {
      headers: { "x-forwarded-for": ip },
    });

  it("serves a safe image with normalized content-type and nosniff", async () => {
    const GET = createTokenImageRoute({
      metadata: {
        read: async () => ({ name: "GREED", symbol: "GREED", imageUrl: "https://ipfs.io/ipfs/QmGreed" }),
      },
      limiter: createLimiter({ windowMs: 60_000, max: 10 }),
      fetch: (async () => png(24, { "content-type": "image/png; charset=binary" })) as typeof fetch,
    });
    const res = await GET(ask(GREED));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await res.arrayBuffer()).byteLength).toBe(24);
  });

  it("refuses invalid mints, missing images, SVG/HTML, oversized bodies, unsafe redirects and upstream errors", async () => {
    const make = (imageUrl: string | undefined, doFetch: typeof fetch, maxBytes?: number) =>
      createTokenImageRoute({
        metadata: { read: async () => (imageUrl ? { name: "GREED", symbol: "GREED", imageUrl } : undefined) },
        limiter: createLimiter({ windowMs: 60_000, max: 30 }),
        fetch: doFetch,
        maxBytes,
      });

    expect((await make(undefined, fetch)(ask("not-a-mint"))).status).toBe(400);
    expect((await make(undefined, fetch)(ask(GREED))).status).toBe(404);
    expect(
      (
        await make(
          "https://ipfs.io/ipfs/svg",
          (async () =>
            new Response("<svg/>", {
              status: 200,
              headers: { "content-type": "image/svg+xml" },
            })) as typeof fetch,
        )(ask(GREED))
      ).status,
    ).toBe(415);
    expect(
      (
        await make(
          "https://ipfs.io/ipfs/big",
          (async () => png(200, { "content-length": "4" })) as typeof fetch,
          100,
        )(ask(GREED))
      ).status,
    ).toBe(413);
    const seen: string[] = [];
    expect(
      (
        await make("https://ipfs.io/ipfs/redir", (async (u: string | URL | Request) => {
          seen.push(String(u));
          return new Response(null, { status: 302, headers: { location: "https://127.0.0.1/secret.png" } });
        }) as typeof fetch)(ask(GREED))
      ).status,
    ).toBe(404);
    expect(seen).toEqual(["https://ipfs.io/ipfs/redir"]);
    expect(
      (
        await make("https://ipfs.io/ipfs/fail", (async () => {
          throw new Error("timeout");
        }) as typeof fetch)(ask(GREED))
      ).status,
    ).toBe(502);
  });

  it("rate limits per visitor address", async () => {
    const GET = createTokenImageRoute({
      metadata: { read: async () => undefined },
      limiter: createLimiter({ windowMs: 60_000, max: 1 }),
    });
    expect((await GET(ask(GREED, "5.5.5.5"))).status).toBe(404);
    expect((await GET(ask(GREED, "5.5.5.5"))).status).toBe(429);
    expect((await GET(ask(GREED, "6.6.6.6"))).status).toBe(404);
  });
});
