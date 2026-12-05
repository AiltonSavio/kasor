import { describe, expect, it } from "vitest";
import { checkPages } from "../scripts/check-hosted-pages.mjs";

const BASE = "https://kasor.example";
const CARD = "9gr9ZpSFquQ5Kz4PGkb6CRMj7nny25CjfZVdQK92Ynwx";
const catalogue = () => Response.json({ packs: [{ code: "meadow_25" }, { code: "aurora_250" }] });

function site(answer: (path: string, nth: number) => Response | undefined) {
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    const path = url.slice(BASE.length);
    asked.push(path);
    const nth = asked.filter((p) => p === path).length;
    return answer(path, nth) ?? (path === "/api/packs" ? catalogue() : new Response("ok"));
  }) as typeof globalThis.fetch;
  return { asked, fetch };
}

const run = (fetch: typeof globalThis.fetch, loads: number) =>
  checkPages({ base: BASE, cards: [CARD], loads, everyMs: 0, fetch, sleep: async () => undefined });

describe("the hosted Pack and Card page check", () => {
  it("opens every Pack page and the Card page in turn, each with the reads its first screen makes", async () => {
    const { asked, fetch } = site(() => undefined);
    const result = await run(fetch, 4);
    expect(asked).toEqual([
      "/api/packs",
      "/packs/meadow_25",
      "/api/packs",
      "/api/packs/meadow_25?view=cards",
      "/api/split/prices?machine=meadow_25",
      "/packs/aurora_250",
      "/api/packs",
      "/api/packs/aurora_250?view=cards",
      "/api/split/prices?machine=aurora_250",
      `/cards/${CARD}`,
      "/api/rpc",
      `/api/cards/${CARD}/picture`,
      `/api/cards/${CARD}/data`,
      "/packs/meadow_25",
      "/api/packs",
      "/api/packs/meadow_25?view=cards",
      "/api/split/prices?machine=meadow_25",
    ]);
    expect(result).toEqual({ loads: 4, requests: 17, failures: [] });
  });

  it("reads the chain for the Card through the site's RPC route, as its Loan and a Repay do", async () => {
    const sent: RequestInit[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      if (url.endsWith("/api/rpc")) sent.push(init);
      return url.endsWith("/api/packs") ? Response.json({ packs: [] }) : new Response("ok");
    }) as typeof globalThis.fetch;
    await run(fetch, 1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe("POST");
    expect(JSON.parse(String(sent[0]?.body))).toMatchObject({ method: "getAccountInfo", params: [CARD, {}] });
  });

  it("fails a load whose page or read answers 5xx, and names the request Cloudflare refused", async () => {
    const refused = () =>
      new Response("error code: 1102", { status: 503, headers: { "cf-ray": "a64e7b028b28ff2c-GRU" } });
    const { fetch } = site((path, nth) => {
      if (path === "/packs/aurora_250" && nth === 1) return refused();
      if (path === `/api/cards/${CARD}/data`) return new Response("{}", { status: 502 });
      return undefined;
    });
    const result = await run(fetch, 3);
    expect(result.failures).toEqual([
      { load: 2, path: "/packs/aurora_250", status: 503, ray: "a64e7b028b28ff2c-GRU", error: "1102" },
      { load: 3, path: `/api/cards/${CARD}/data`, status: 502, ray: undefined, error: undefined },
    ]);
  });

  it("counts a request that never answers as a failure", async () => {
    const { fetch } = site((path) => {
      if (path === "/packs/meadow_25") throw new Error("socket hang up");
      return undefined;
    });
    const result = await run(fetch, 1);
    expect(result.failures).toEqual([
      { load: 1, path: "/packs/meadow_25", status: 0, ray: undefined, error: "socket hang up" },
    ]);
  });

  it("does not count a 404 or a 429: only the server failing is this check's business", async () => {
    const { fetch } = site((path) =>
      path.startsWith("/api/cards/") ? new Response("{}", { status: 429 }) : undefined,
    );
    expect((await run(fetch, 3)).failures).toEqual([]);
  });

  it("keeps asking for the pack list when its first answers are refused, and counts each refusal", async () => {
    const { fetch } = site((path, nth) =>
      path === "/api/packs" && nth <= 2 ? new Response("", { status: 503 }) : undefined,
    );
    const result = await run(fetch, 1);
    expect(result.failures.map((f) => [f.load, f.path, f.status])).toEqual([
      [0, "/api/packs", 503],
      [0, "/api/packs", 503],
    ]);
    expect(result.loads).toBe(1);
  });

  it("starts each load its interval after the last one started, whatever the load took", async () => {
    const waits: number[] = [];
    let clock = 0;
    const { fetch } = site(() => {
      clock += 100;
      return undefined;
    });
    await checkPages({
      base: BASE,
      cards: [CARD],
      loads: 3,
      everyMs: 3000,
      fetch,
      sleep: async (ms: number) => {
        waits.push(ms);
        clock += ms;
      },
      now: () => clock,
    });
    // A Pack load makes four requests of 100 ms each: the wait is what is left of its three seconds.
    expect(waits).toEqual([2600, 2600]);
  });

  it("reports a pack list that never answers as a failed check with no load made", async () => {
    const { fetch } = site((path) => (path === "/api/packs" ? new Response("", { status: 500 }) : undefined));
    const result = await run(fetch, 5);
    expect(result.loads).toBe(0);
    expect(result.failures).toHaveLength(10);
  });

  it("fails, without a load, a site whose pack list is not a pack list (the bare domain answers with a redirect)", async () => {
    const { fetch } = site((path) => (path === "/api/packs" ? new Response("", { status: 302 }) : undefined));
    const result = await run(fetch, 5);
    expect(result.loads).toBe(0);
    expect(result.failures[0]).toEqual({
      load: 0,
      path: "/api/packs",
      status: 302,
      ray: undefined,
      error: "no pack list",
    });
  });
});
