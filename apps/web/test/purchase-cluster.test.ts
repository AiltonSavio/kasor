import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { purchases, startPurchases, stopPurchases } from "@/server/purchases/runtime";

const genesis = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const paused = () => "paused" in purchases("reserve");

async function start(first: string | undefined, second: string | undefined, mode?: string) {
  vi.useFakeTimers();
  vi.stubEnv("ALERT_WEBHOOK_URL", undefined);
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const logs = vi.spyOn(console, "log").mockImplementation(() => {});
  const answers = { first, second };
  vi.stubGlobal("fetch", async (url: string) => {
    const result = url === "https://a.example" ? answers.first : answers.second;
    if (!result) throw new Error("offline");
    return Response.json({ result });
  });
  const dir = mkdtempSync(join(tmpdir(), "cluster-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  await startPurchases({
    NODE_ENV: "test",
    KASOR_MODE: mode,
    KASOR_COMMIT: "candidate",
    PURCHASE_DB_FILE: join(dir, "p.sqlite"),
    PURCHASE_RPC_URL: "https://a.example",
    PURCHASE_RPC_URL_2: "https://b.example",
  });
  expect(purchases("read")).toHaveProperty("service");
  return {
    answers,
    alerts: () => errors.mock.calls.map(([line]) => JSON.parse(line).event),
    returns: (msg: string) => logs.mock.calls.filter(([line]) => JSON.parse(line).msg === msg).length,
  };
}

afterEach(() => {
  stopPurchases();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const checks = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000);

it("keeps sales and payment reads open but waits for the second provider before resuming proofs", async () => {
  const { answers } = await start(genesis, genesis);
  answers.second = undefined;
  await checks(1);
  const running = purchases("reserve");
  if ("paused" in running) throw new Error(running.paused);
  const proof = vi.spyOn(running.service, "tickProof");
  const origin = vi.spyOn(running.service, "tickOrigin");
  const reader = vi.spyOn(running.service, "tickChain");
  await checks(1);
  expect(proof).not.toHaveBeenCalled();
  expect(origin).not.toHaveBeenCalled();
  expect(reader).toHaveBeenCalled();
  answers.second = genesis;
  await checks(1);
  await vi.advanceTimersByTimeAsync(2000);
  expect(proof).toHaveBeenCalled();
  expect(origin).toHaveBeenCalled();
});

it.each([
  ["first", "payment", true],
  ["second", "proof", false],
] as const)("reports each %s provider outage and return once", async (key, role, shouldPause) => {
  const { answers, alerts, returns } = await start(genesis, genesis);
  expect(paused()).toBe(false);
  for (let outage = 1; outage <= 2; outage++) {
    answers[key] = undefined;
    await checks(2);
    expect(paused()).toBe(false);
    expect(alerts()).toHaveLength(outage - 1);
    await checks(1);
    expect(paused()).toBe(shouldPause);
    expect(alerts()).toEqual(Array(outage).fill(`${role}-rpc-silent`));
    await checks(6);
    expect(paused()).toBe(shouldPause);
    expect(alerts()).toHaveLength(outage);
    expect(returns(`${role}-rpc-returned`)).toBe(outage - 1);
    answers[key] = genesis;
    await checks(1);
    expect(paused()).toBe(false);
    await checks(1);
    expect(returns(`${role}-rpc-returned`)).toBe(outage);
  }
});

it.each(["first", "second"] as const)("waits for the %s provider to confirm at startup", async (key) => {
  const { answers } = await start(
    key === "first" ? undefined : genesis,
    key === "second" ? undefined : genesis,
  );
  await checks(4);
  expect(paused()).toBe(true);
  answers[key] = genesis;
  await checks(1);
  expect(paused()).toBe(false);
});

it.each(["first", "second"] as const)(
  "revokes the %s provider's confirmation on a wrong hash",
  async (key) => {
    const { answers, alerts } = await start(genesis, genesis);
    answers[key] = "another cluster";
    await checks(1);
    expect(paused()).toBe(true);
    expect(alerts()).toEqual(["genesis-mismatch"]);
    answers[key] = undefined;
    await checks(1);
    expect(paused()).toBe(true);
    answers[key] = genesis;
    await checks(1);
    expect(paused()).toBe(false);
  },
);

it("constructs the held service but starts no payment timers for its lifetime", async () => {
  await start(genesis, genesis, "held");
  const running = purchases("reserve");
  if ("paused" in running) throw new Error(running.paused);
  const ticks = (["tickForward", "tickOpen", "tickChain", "tickProof"] as const).map((name) =>
    vi.spyOn(running.service, name),
  );
  vi.stubEnv("KASOR_MODE", "enabled");
  await vi.advanceTimersByTimeAsync(900_000);
  for (const tick of ticks) expect(tick).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
