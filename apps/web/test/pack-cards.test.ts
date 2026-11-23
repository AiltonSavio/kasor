import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { packContents, parsePackCards, parsePulls } from "../src/server/packCards";

const nfts = readFileSync(new URL("./fixtures/getNfts-onepiece_50.json", import.meta.url), "utf8");
const winners = readFileSync(
  new URL("./fixtures/getRecentWinners-onepiece_50.json", import.meta.url),
  "utf8",
);

describe("the cards a pack holds (real devnet response)", () => {
  const cards = parsePackCards(nfts);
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
  it("is empty for a body that is not the list", () => {
    expect(parsePackCards("not json")).toEqual([]);
    expect(parsePackCards('{"nfts":"x"}')).toEqual([]);
  });
});

describe("the latest pulls (real devnet response)", () => {
  const pulls = parsePulls(winners);
  it("reads the card, its value and tier, without the winner's wallet", () => {
    expect(pulls.length).toBeGreaterThan(0);
    expect(pulls[0]).toMatchObject({
      tier: expect.stringMatching(/^(epic|rare|uncommon|common)$/),
      insuredValue: expect.any(Number),
    });
    expect(JSON.stringify(pulls)).not.toContain("winner");
  });
});

describe("packContents", () => {
  const fake = (calls: string[]) =>
    (async (url: string) => {
      calls.push(String(url));
      return new Response(String(url).includes("getNfts") ? nfts : winners, { status: 200 });
    }) as unknown as typeof fetch;
  it("asks Collector Crypt once for each list and remembers the answer for five minutes", async () => {
    const calls: string[] = [];
    const first = await packContents("onepiece_50", { fetchFn: fake(calls), now: () => 1_000_000 });
    expect(first.cards.length).toBeGreaterThan(0);
    expect(calls).toHaveLength(2);
    await packContents("onepiece_50", { fetchFn: fake(calls), now: () => 1_000_000 + 60_000 });
    expect(calls).toHaveLength(2);
    await packContents("onepiece_50", { fetchFn: fake(calls), now: () => 1_000_000 + 6 * 60_000 });
    expect(calls).toHaveLength(4);
  });
  it("does not remember a failure", async () => {
    const calls: string[] = [];
    const down = (async (url: string) => {
      calls.push(String(url));
      return new Response("", { status: 503 });
    }) as unknown as typeof fetch;
    expect((await packContents("down_pack", { fetchFn: down, now: () => 9_000_000 })).cards).toEqual([]);
    await packContents("down_pack", { fetchFn: down, now: () => 9_000_001 });
    expect(calls).toHaveLength(4);
  });
});
