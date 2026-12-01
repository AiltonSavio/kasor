import { describe, expect, it } from "vitest";
import { pacedRpc } from "../src/lib/pm/rpc";

function harness(statuses: number[]) {
  let clock = 0;
  const sleeps: number[] = [];
  const calls: number[] = [];
  let i = 0;
  const fetcher = (async () => {
    calls.push(clock);
    const status = statuses[Math.min(i++, statuses.length - 1)];
    return status === 200 ? new Response(JSON.stringify({ result: "ok" })) : new Response("no", { status });
  }) as unknown as typeof fetch;
  const rpc = pacedRpc("https://rpc.test", {
    fetch: fetcher,
    sleep: async (ms) => {
      sleeps.push(ms);
      const wake = clock + ms;
      await Promise.resolve();
      clock = Math.max(clock, wake);
    },
    now: () => clock,
  });
  return { rpc, sleeps, calls };
}

describe("the data RPC", () => {
  it("starts parallel callers 350 ms apart: each waits 350 ms longer than the one before", async () => {
    const { rpc, calls, sleeps } = harness([200]);
    await Promise.all([rpc("a", []), rpc("b", []), rpc("c", [])]);
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([0, 350, 700]);
  });
  it("retries a rate limit up to 30 times, backing off to 15 s, then names PM_DATA_RPC_URL", async () => {
    const { rpc, calls, sleeps } = harness([429]);
    await expect(rpc("getTransaction", [])).rejects.toThrow(/PM_DATA_RPC_URL/);
    expect(calls).toHaveLength(30);
    expect(Math.max(...sleeps)).toBe(15_000);
  });
  it("gets through a rate limit that lasts 20 calls", async () => {
    const { rpc } = harness([...Array(20).fill(429), 200]);
    expect(await rpc("getTransaction", [])).toBe("ok");
  });
  it("does not retry a refusal that is not a rate limit or a server fault", async () => {
    const { rpc, calls } = harness([403]);
    await expect(rpc("x", [])).rejects.toThrow(/HTTP 403/);
    expect(calls).toHaveLength(1);
  });
});
