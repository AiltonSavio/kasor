import { onlineManager } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { capabilitiesRead, lendingReaders, parseCapabilities } from "../src/lib/data/capabilities";
import { newDataClient } from "../src/lib/data/client";

const table = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";
const yes = {
  borrowing: true,
  email: true,
  legacy: true,
  compressed: true,
  pnftTable: table,
  compressedTable: table,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("an empty answer offers no Loan anywhere", () => {
  const answer = parseCapabilities({});
  expect(answer.borrowing).toBe(false);
  expect(answer.legacy).toBe(false);
  expect(answer.compressed).toBe(false);
});

it.each([
  ["yes", yes, true],
  ["no", { borrowing: false, email: false, pnft: false, legacy: false, compressed: false }, false],
  ["not said", {}, false],
  [
    "malformed",
    {
      borrowing: "false",
      email: "true",
      pnft: 1,
      legacy: "yes",
      compressed: "true",
      pnftTable: "bad",
      compressedTable: 1,
    },
    false,
  ],
  ["null", null, false],
  ["string", "yes", false],
  ["number", 1, false],
  ["could not ask", undefined, false],
] as const)("capabilities when the answer is %s", (_, body, on) => {
  const answer = body === undefined ? undefined : parseCapabilities(body);
  expect(answer?.email ?? false).toBe(on);
  expect(answer?.borrowing ?? false).toBe(on);
  expect(answer?.legacy ?? false).toBe(on);
  expect(answer?.compressed ?? false).toBe(on);
  expect(answer?.pnftTable).toBe(on ? table : undefined);
  expect(answer?.compressedTable).toBe(on ? table : undefined);
});

it("an Exit can use a table with lending off", () => {
  expect(parseCapabilities({ pnftTable: table, compressedTable: table })).toMatchObject({
    pnftTable: table,
    compressedTable: table,
  });
});

it("shares one answer across simultaneous Card readers and the next screen", async () => {
  const client = newDataClient();
  const ask = vi.fn(async () => Response.json(yes));
  vi.stubGlobal("fetch", ask);
  const readers = lendingReaders(client);
  expect(await Promise.all([readers.legacyLending(), readers.compressedLending()])).toEqual([true, true]);
  expect(await client.fetchQuery(capabilitiesRead())).toEqual(yes);
  expect(ask).toHaveBeenCalledTimes(1);
  client.clear();
});

it.each([
  ["missing", async () => Response.json(yes, { status: 404 })],
  ["unavailable", async () => new Response(null, { status: 503 })],
  ["invalid JSON", async () => new Response("{")],
  [
    "offline",
    async () => {
      throw new Error("offline");
    },
  ],
] as const)("an %s route is a failed read and cannot offer lending", async (_, ask) => {
  const client = newDataClient();
  vi.stubGlobal("fetch", ask);
  const readers = lendingReaders(client);
  expect(await Promise.all([readers.legacyLending(), readers.compressedLending()])).toEqual([false, false]);
  expect(client.getQueryState(capabilitiesRead().queryKey)?.status).toBe("error");
  client.clear();
});

it("a failed fresh check cannot let a Card borrow from a cached yes, and an explicit no replaces it", async () => {
  const client = newDataClient();
  const read = capabilitiesRead();
  client.setQueryData(read.queryKey, parseCapabilities(yes));
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await client.prefetchQuery({ ...read, staleTime: 0 });
  expect(client.getQueryData(read.queryKey)?.borrowing).toBe(true);
  expect(await lendingReaders(client).legacyLending()).toBe(false);
  vi.stubGlobal("fetch", async () => Response.json({ borrowing: false }));
  expect((await client.fetchQuery({ ...read, staleTime: 0 })).borrowing).toBe(false);
  client.clear();
});

it("an offline browser still settles the check instead of keeping a Loan available until reconnect", async () => {
  const client = newDataClient();
  const read = capabilitiesRead();
  client.setQueryData(read.queryKey, parseCapabilities(yes));
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  onlineManager.setOnline(false);
  try {
    const refresh = client.prefetchQuery({ ...read, staleTime: 0 });
    expect(client.getQueryState(read.queryKey)?.fetchStatus).not.toBe("paused");
    await refresh;
    expect(client.getQueryState(read.queryKey)?.status).toBe("error");
  } finally {
    onlineManager.setOnline(true);
    client.clear();
  }
});

it.each([false, undefined])("eligibility is independent of borrowing=%s", async (borrowing) => {
  const client = newDataClient();
  client.setQueryData(
    capabilitiesRead().queryKey,
    parseCapabilities({ borrowing, legacy: true, compressed: true }),
  );
  const readers = lendingReaders(client);
  expect(await Promise.all([readers.legacyLending(), readers.compressedLending()])).toEqual([true, true]);
  client.clear();
});

it("invalid table names are absent from the answer", () => {
  const answer = parseCapabilities({ pnftTable: false, compressedTable: "bad" });
  expect(answer).not.toHaveProperty("pnftTable");
  expect(answer).not.toHaveProperty("compressedTable");
});
