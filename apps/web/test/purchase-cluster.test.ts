import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { purchases, startPurchases, stopPurchases } from "@/server/purchases/runtime";

const genesis = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const paused = () => "paused" in purchases("reserve");

async function start(first: string | undefined, second: string | undefined) {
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
    PURCHASE_DB_FILE: join(dir, "p.sqlite"),
    PURCHASE_RPC_URL: "https://a.example",
    PURCHASE_RPC_URL_2: "https://b.example",
  });
  expect(purchases("read")).toHaveProperty("service");
  return {
    answers,
    alerts: () => errors.mock.calls.map(([line]) => JSON.parse(line).event),
    returns: () => logs.mock.calls.filter(([line]) => JSON.parse(line).msg === "proof-rpc-returned").length,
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

it("keeps selling through second provider silence and reports each outage and return once", async () => {
  const { answers, alerts, returns } = await start(genesis, genesis);
  expect(paused()).toBe(false);
  for (let outage = 1; outage <= 2; outage++) {
    answers.second = undefined;
    await checks(2);
    expect(paused()).toBe(false);
    expect(alerts()).toHaveLength(outage - 1);
    await checks(1);
    expect(alerts()).toEqual(Array(outage).fill("proof-rpc-silent"));
    await checks(6);
    expect(paused()).toBe(false);
    expect(alerts()).toHaveLength(outage);
    answers.second = genesis;
    await checks(2);
    expect(returns()).toBe(outage);
  }
});

it("pauses only on the third consecutive reader miss and resumes on one answer", async () => {
  const { answers } = await start(genesis, genesis);
  answers.first = undefined;
  await checks(2);
  expect(paused()).toBe(false);
  await checks(1);
  expect(paused()).toBe(true);
  answers.first = genesis;
  await checks(1);
  expect(paused()).toBe(false);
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
