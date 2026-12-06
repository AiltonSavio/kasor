import { expect, it, vi } from "vitest";
import { fromEdge } from "../worker/publicCache";

it("shares a complete split origin answer on the second visit, and retries an incomplete response or a 503", async () => {
  const request = new Request("https://kasor.test/api/split/prices?machine=pokemon_25");
  let stored: Response | undefined;
  const cache: Pick<Cache, "match" | "put"> = {
    match: async () => stored?.clone(),
    put: async (_key, value) => {
      stored = value;
    },
  };
  const jobs: Promise<unknown>[] = [];
  const read = vi
    .fn(async () =>
      Response.json({ available: true, questions: [{ id: "tier" }, { id: "grade" }], stock: { tiers: [] } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "cache-control": "no-store" } }))
    .mockResolvedValueOnce(Response.json({ available: true, questions: [] }));
  const visit = () => fromEdge(request, read, cache, (work) => jobs.push(work));
  expect((await visit()).headers.get("cache-control")).toBe("no-store");
  expect((await visit()).headers.get("cache-control")).toBe("no-store");
  expect(jobs).toHaveLength(0);
  expect((await visit()).headers.get("cache-control")).toContain("s-maxage=60");
  await Promise.all(jobs);
  expect((await visit()).status).toBe(200);
  expect(read).toHaveBeenCalledTimes(3);
});

it("retains the shared lifetime on a hit while requiring browsers to revalidate", async () => {
  const request = new Request("https://kasor.test/api/packs");
  const stored = Response.json(
    { packs: [] },
    {
      headers: {
        "cache-control": "public, max-age=14400, s-maxage=52, stale-while-revalidate=1",
        age: "8",
        "cf-cache-status": "HIT",
        "server-timing": "store;dur=180, worker;dur=210",
      },
    },
  );
  const read = vi.fn();
  const response = await fromEdge(request, read, { match: async () => stored, put: vi.fn() }, vi.fn());
  expect(response.headers.get("cache-control")).toBe(
    "public, max-age=0, s-maxage=52, stale-while-revalidate=1",
  );
  expect(response.headers.get("age")).toBe("8");
  expect(response.headers.get("cf-cache-status")).toBe("HIT");
  expect(response.headers.get("server-timing")).toBeNull();
  expect(await response.json()).toEqual({ packs: [] });
  expect(read).not.toHaveBeenCalled();
});
