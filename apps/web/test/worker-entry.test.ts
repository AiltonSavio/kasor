import { describe, expect, it } from "vitest";
import { HIDE_HEADER, US_SENTENCE } from "../src/server/country";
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
    expect(await page.text()).toContain(US_SENTENCE);
    const api = await serve(get("/api/attest/capabilities"), f);
    expect(api.status).toBe(451);
    expect(await api.json()).toEqual({ error: US_SENTENCE, code: "COUNTRY_BLOCKED" });
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(seen).toEqual([]);
  });

  it("serves the same United States request on the devnet build", async () => {
    const { f, seen } = front({ network: "devnet", country: "US" });
    const page = await serve(get("/"), f);
    expect(page.status).toBe(200);
    expect(seen.map((s) => s.by)).toEqual(["app"]);
  });

  it("for South Korea on mainnet marks the page, tells the server, and keeps the Predictions screens away", async () => {
    const { f, seen } = front({ network: "mainnet", country: "KR" });
    const page = await serve(get("/"), f);
    expect(page.headers.get("x-marked")).toBe("predictions");
    expect(seen[0]?.request.headers.get(HIDE_HEADER)).toBe("predictions");
    const moved = await serve(get("/predictions/7xKX?side=yes"), f);
    expect(moved.status).toBe(302);
    expect(moved.headers.get("location")).toBe("https://kasor.test/");
    expect(seen).toHaveLength(1);
  });

  it("marks only pages: an API answer goes out as the server gave it", async () => {
    const { f } = front({
      network: "mainnet",
      country: "KR",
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

  it("passes the pack, Purchase, Pack Split, checkout and Pack or Pump routes to the server that owns their records", async () => {
    const { f, seen } = front();
    for (const path of [
      "/api/cc/generatePack",
      "/api/purchases",
      "/api/purchases/12",
      "/api/purchases/cancel",
      "/api/split/open",
      "/api/split/list",
      "/api/checkout/sessions",
      "/api/checkout/sessions/0123/result",
      "/api/pack-or-pump",
    ])
      await serve(get(path), f);
    await serve(get("/api/packs"), f);
    await serve(get("/api/purchasesx"), f);
    await serve(get("/"), f);
    expect(seen.map((s) => s.by)).toEqual([
      "origin",
      "origin",
      "origin",
      "origin",
      "origin",
      "origin",
      "origin",
      "origin",
      "origin",
      "app",
      "app",
      "app",
    ]);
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
      error: "Packs are away for a moment. Try again shortly.",
      code: "ORIGIN_UNREACHABLE",
    });
  });

  it("never shares a bet's quote at the edge: every request reaches the app and is sent no-store, even if the app marks it public", async () => {
    let shared = 0;
    const { f, seen } = front({
      app: async (request) => {
        seen.push({ by: "app", request });
        return Response.json({ price: 1 }, { headers: { "cache-control": "public, s-maxage=60" } });
      },
      shared: async (_request, read) => {
        shared++;
        return read();
      },
    });
    const path = "/api/predict/quote?marketId=m&side=yes&amount=1000000";
    const answers = [await serve(get(path), f), await serve(get(path), f)];
    expect(answers.map((a) => a.headers.get("cache-control"))).toEqual(["no-store", "no-store"]);
    expect(seen).toHaveLength(2);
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
