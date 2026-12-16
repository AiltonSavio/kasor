import type { Pack } from "@/lib/packs";

export type FixtureAnswer = { json: unknown; status?: number } | "pending";

function rpcAnswer(body: string | undefined): FixtureAnswer | undefined {
  let call: { jsonrpc?: unknown; id?: unknown; method?: unknown };
  try {
    call = JSON.parse(body ?? "");
  } catch {
    return undefined;
  }
  const value = call.method === "getBalance" ? 0 : call.method === "getAccountInfo" ? null : undefined;
  if (call.jsonrpc === undefined || value === undefined) return undefined;
  return { json: { jsonrpc: "2.0", id: call.id, result: { context: { slot: 1 }, value } } };
}

export function fixtureAnswer(url: string, packs: Pack[], body?: string): FixtureAnswer | undefined {
  const { pathname, searchParams } = new URL(url, "http://fixture");
  if (pathname === "/api/packs") return { json: { packs } };
  if (/^\/api\/packs\/[^/]+$/.test(pathname)) return { json: { items: [] } };
  if (pathname === "/api/split/prices") return { json: { questions: [] } };
  if (pathname === "/api/split/list") return { json: { splits: [] } };
  if (pathname === "/api/pm/markets") return { json: { markets: [] } };
  if (pathname === "/api/purchases") {
    const json = {
      network: searchParams.get("network"),
      wallet: searchParams.get("wallet"),
      seq: 0,
      purchases: [],
    };
    return { json };
  }
  return rpcAnswer(body);
}

export function answerFetch(
  answer: (url: string, body: string | undefined) => FixtureAnswer | undefined,
): () => void {
  const real = window.fetch;
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const found = answer(url, typeof init?.body === "string" ? init.body : undefined);
    if (found === undefined) return real.call(window, input, init);
    if (found === "pending") return new Promise<Response>(() => {});
    return Promise.resolve(Response.json(found.json, { status: found.status ?? 200 }));
  };
  return () => {
    window.fetch = real;
  };
}
