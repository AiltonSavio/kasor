import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE_PROGRAM } from "../src/lib/config";
import {
  forgetPackPages,
  machineIsCore,
  type OwnersOf,
  packPage,
  parsePackCards,
  parsePulls,
  pullsPage,
} from "../src/server/packCards";

const nfts = readFileSync(new URL("./fixtures/getNfts-onepiece_50.json", import.meta.url), "utf8");
const winners = readFileSync(new URL("./fixtures/getAllWinners-onepiece_50.json", import.meta.url), "utf8");

beforeEach(() => forgetPackPages());

describe("the cards a pack holds (real devnet response)", () => {
  const { items: cards } = parsePackCards(nfts);
  it("reads the address, name, image, insured value and tier of each card, highest value first", () => {
    expect(cards.length).toBeGreaterThan(0);
    expect(cards[0]).toMatchObject({
      address: "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy",
      name: "2025 #020 We Are! PSA 9 One Piec",
      insuredValue: 4843.44,
      tier: "epic",
    });
    expect(cards[0]?.image).toMatch(/^https:/);
    const values = cards.map((c) => c.insuredValue ?? 0);
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });
  it("gives the cursor for the next page only while there is one", () => {
    expect(parsePackCards(JSON.stringify({ nfts: [], hasMore: true, nextCursor: "c1" })).nextCursor).toBe(
      "c1",
    );
    expect(
      parsePackCards(JSON.stringify({ nfts: [], hasMore: false, nextCursor: "c1" })).nextCursor,
    ).toBeUndefined();
  });
  it("is empty for a body that is not the list", () => {
    expect(parsePackCards("not json").items).toEqual([]);
    expect(parsePackCards('{"nfts":"x"}').items).toEqual([]);
  });
});

describe("the latest pulls (real devnet response)", () => {
  const { items: pulls, nextCursor } = parsePulls(winners);
  it("reads the card, its image, value, tier and time, without the winner's wallet", () => {
    expect(pulls).toHaveLength(24);
    expect(pulls[0]).toMatchObject({
      tier: expect.stringMatching(/^(epic|rare|uncommon|common)$/),
      insuredValue: expect.any(Number),
      at: expect.stringMatching(/^2026-/),
    });
    expect(pulls.every((p) => p.image?.startsWith("https://"))).toBe(true);
    expect(JSON.stringify(pulls)).not.toContain("winner");
  });
  it("carries the cursor for the next page", () => {
    expect(nextCursor).toBeTruthy();
  });
});

describe("paging and the cache", () => {
  const fake = (calls: string[], body = nfts) =>
    (async (url: string) => {
      calls.push(String(url));
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
  it("asks once per page and remembers the answer for five minutes", async () => {
    const calls: string[] = [];
    const t = 1_000_000;
    expect(
      (await packPage("onepiece_50", undefined, { fetchFn: fake(calls), now: () => t }))?.items.length,
    ).toBeGreaterThan(0);
    await packPage("onepiece_50", undefined, { fetchFn: fake(calls), now: () => t + 60_000 });
    expect(calls).toHaveLength(1);
    await packPage("onepiece_50", "next", { fetchFn: fake(calls), now: () => t + 60_000 });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("cursor=next");
    await packPage("onepiece_50", undefined, { fetchFn: fake(calls), now: () => t + 6 * 60_000 });
    expect(calls).toHaveLength(3);
  });
  it("pulls come from getAllWinners", async () => {
    const calls: string[] = [];
    const page = await pullsPage("onepiece_50", undefined, { fetchFn: fake(calls, winners), now: () => 5 });
    expect(page?.items).toHaveLength(24);
    expect(calls[0]).toContain("/api/getAllWinners?packType=onepiece_50");
  });
  it("does not remember a failure", async () => {
    const calls: string[] = [];
    const down = (async (url: string) => {
      calls.push(String(url));
      return new Response("", { status: 503 });
    }) as unknown as typeof fetch;
    expect(await packPage("down_pack", undefined, { fetchFn: down, now: () => 9_000_000 })).toBeUndefined();
    await packPage("down_pack", undefined, { fetchFn: down, now: () => 9_000_001 });
    expect(calls).toHaveLength(2);
  });
});

describe("a machine is offered only when its cards are Core", () => {
  const ok = (async () => new Response(nfts, { status: 200 })) as unknown as typeof fetch;
  const down = (async () => new Response("", { status: 500 })) as unknown as typeof fetch;
  const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const owners =
    (programFor: (address: string, index: number) => string | undefined): OwnersOf =>
    async (addresses) =>
      new Map(addresses.map((a, i) => [a, programFor(a, i)]));
  const failing: OwnersOf = async () => {
    throw new Error("rpc down");
  };

  it("accepts a page where every card account is owned by the Core program", async () => {
    expect(await machineIsCore("m1", { fetchFn: ok, owners: owners(() => CORE_PROGRAM) })).toBe(true);
  });
  it("rejects a machine with one token or programmable NFT on its page, as read from the chain", async () => {
    expect(
      await machineIsCore("m2", { fetchFn: ok, owners: owners((_, i) => (i === 1 ? token : CORE_PROGRAM)) }),
    ).toBe(false);
  });
  it("rejects a card whose account the chain says does not exist", async () => {
    expect(
      await machineIsCore("m3", {
        fetchFn: ok,
        owners: owners((_, i) => (i === 0 ? undefined : CORE_PROGRAM)),
      }),
    ).toBe(false);
  });

  it("says unknown, not 'not Core', when the page or the chain cannot be read and nothing was known before", async () => {
    expect(await machineIsCore("m4", { fetchFn: down, owners: owners(() => CORE_PROGRAM) })).toBeUndefined();
    expect(await machineIsCore("m5", { fetchFn: ok, owners: failing })).toBeUndefined();
  });
  it("keeps the last verdict read from the chain when a later read fails", async () => {
    const t = 1_000_000;
    expect(await machineIsCore("m6", { fetchFn: ok, owners: owners(() => CORE_PROGRAM), now: () => t })).toBe(
      true,
    );
    expect(await machineIsCore("m6", { fetchFn: ok, owners: failing, now: () => t + 10 * 60_000 })).toBe(
      true,
    );
    expect(await machineIsCore("m6", { fetchFn: down, owners: failing, now: () => t + 20 * 60_000 })).toBe(
      true,
    );
    expect(await machineIsCore("m7", { fetchFn: ok, owners: owners(() => token), now: () => t })).toBe(false);
    expect(await machineIsCore("m7", { fetchFn: ok, owners: failing, now: () => t + 10 * 60_000 })).toBe(
      false,
    );
  });
  it("reads the chain once per five minutes per machine", async () => {
    let reads = 0;
    const counting: OwnersOf = async (addresses) => {
      reads++;
      return new Map(addresses.map((a) => [a, CORE_PROGRAM]));
    };
    const t = 5_000_000;
    await machineIsCore("m8", { fetchFn: ok, owners: counting, now: () => t });
    await machineIsCore("m8", { fetchFn: ok, owners: counting, now: () => t + 60_000 });
    expect(reads).toBe(1);
    await machineIsCore("m8", { fetchFn: ok, owners: counting, now: () => t + 6 * 60_000 });
    expect(reads).toBe(2);
  });
});
