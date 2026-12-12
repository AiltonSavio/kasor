import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE_PROGRAM } from "../src/lib/config";
import {
  batchesOf,
  forgetPackPages,
  type Limiter,
  machineVerdict,
  type OwnersOf,
  type PackCard,
  type Page,
  type Pull,
  packPage,
  parsePackCards,
  parsePullCounts,
  parsePulls,
  pullsPage,
} from "../src/server/packCards";
import { LimitBusy } from "../src/server/rateLimit";
import type { PageStore } from "../src/server/sharedPages";

const nfts = readFileSync(new URL("./fixtures/getNfts-onepiece_50.json", import.meta.url), "utf8");
const winners = readFileSync(new URL("./fixtures/getAllWinners-onepiece_50.json", import.meta.url), "utf8");

beforeEach(() => forgetPackPages());

const shared = (): PageStore<Page<PackCard | Pull>> => {
  const copies = new Map<string, unknown>();
  return {
    get: async (key) =>
      structuredClone(copies.get(key)) as Awaited<ReturnType<PageStore<Page<PackCard | Pull>>["get"]>>,
    put: async (key, entry) => void copies.set(key, structuredClone(entry)),
  };
};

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

describe("a card's full name (QA S8)", () => {
  it("takes Collector Crypt's description when it continues the cut name, and drops one that does not", () => {
    const { items } = parsePackCards(
      JSON.stringify({
        nfts: [
          {
            nft_address: "a",
            name: "1999 #2 Blastoise-Holo PSA 8 Gam",
            description: "1999 #2 Blastoise-Holo PSA 8 Game",
          },
          { nft_address: "b", name: "2025 #083 Charcadet PSA 8", description: "2025 #083 Charcadet PSA 8" },
          { nft_address: "c", name: "Other", description: "Something else entirely" },
        ],
      }),
    );
    expect(items.map((i) => i.fullName)).toEqual(["1999 #2 Blastoise-Holo PSA 8 Game", undefined, undefined]);
  });
  it("reads a pull's full name from its metadata, trimming the cut name's trailing space", () => {
    const { items } = parsePulls(
      JSON.stringify({
        data: [
          {
            nft: {
              id: "x",
              content: {
                metadata: {
                  name: "2026 #087 Espurr PSA 9 Japanese ",
                  description: "2026 #087 Espurr PSA 9 Japanese M3-Nullifying Zero",
                },
              },
            },
          },
        ],
      }),
    );
    expect(items[0]?.fullName).toBe("2026 #087 Espurr PSA 9 Japanese M3-Nullifying Zero");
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
    let refresh: Promise<unknown> | undefined;
    await packPage("onepiece_50", undefined, {
      fetchFn: fake(calls),
      now: () => t + 6 * 60_000,
      background: (work) => {
        refresh = work;
      },
    });
    await refresh;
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

describe("Latest pulls while the budget is spent (QA 2026-11-27, defect 5: 93 s to 8.5 min)", () => {
  const ok = (calls: string[]) =>
    (async (url: string) => {
      calls.push(String(url));
      return new Response(winners, { status: 200 });
    }) as unknown as typeof fetch;
  const spent: Limiter = {
    acquire: (maxWaitMs) =>
      maxWaitMs !== undefined && maxWaitMs < 300_000
        ? Promise.reject(new LimitBusy(300_000))
        : new Promise(() => {}),
  };

  it("serves the page it has at once when it is older than five minutes, and refreshes it behind", async () => {
    const calls: string[] = [];
    await pullsPage("onepiece_50", undefined, { fetchFn: ok(calls), now: () => 0 });
    const background: Promise<unknown>[] = [];
    const late = await Promise.race([
      pullsPage("onepiece_50", undefined, {
        fetchFn: ok(calls),
        limiter: spent,
        now: () => 10 * 60_000,
        background: (work) => void background.push(work),
      }),
      new Promise<"waited">((resolve) => setTimeout(() => resolve("waited"), 200)),
    ]);
    expect(late).not.toBe("waited");
    expect((late as Page<Pull>).items).toHaveLength(24);
    expect(background).toHaveLength(1);
  });

  it("asks Collector Crypt once for the same page however many visits arrive while it is out", async () => {
    const calls: string[] = [];
    let release: (() => void) | undefined;
    const slow = (async (url: string) => {
      calls.push(String(url));
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return new Response(winners, { status: 200 });
    }) as unknown as typeof fetch;
    const visits = [1, 2, 3].map(() => pullsPage("onepiece_50", undefined, { fetchFn: slow, now: () => 0 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    release?.();
    const pages = await Promise.all(visits);
    expect(calls).toHaveLength(1);
    expect(pages.every((p) => p?.items.length === 24)).toBe(true);
  });

  it("says not now, quickly, to a Player when nothing is known and the budget is further away than the wait", async () => {
    const calls: string[] = [];
    const answer = await Promise.race([
      pullsPage("onepiece_50", undefined, { fetchFn: ok(calls), limiter: spent, now: () => 0 }),
      new Promise<"waited">((resolve) => setTimeout(() => resolve("waited"), 200)),
    ]);
    expect(answer).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it("does not hammer the service when a refresh keeps failing", async () => {
    const calls: string[] = [];
    await pullsPage("onepiece_50", undefined, { fetchFn: ok(calls), now: () => 0 });
    const down = (async (url: string) => {
      calls.push(String(url));
      return new Response("", { status: 503 });
    }) as unknown as typeof fetch;
    for (const at of [10 * 60_000, 10 * 60_000 + 1_000, 10 * 60_000 + 2_000]) {
      let refresh: Promise<unknown> | undefined;
      const page = await pullsPage("onepiece_50", undefined, {
        fetchFn: down,
        now: () => at,
        background: (work) => {
          refresh = work;
        },
      });
      await refresh;
      expect(page?.items).toHaveLength(24);
    }
    expect(calls.length).toBe(2);
  });
});

describe("a machine nobody has pulled from yet", () => {
  const empty = JSON.stringify({ success: true, data: [], hasMore: false });
  const answering = (calls: string[], body: string, status = 200) =>
    (async (url: string) => {
      calls.push(String(url));
      return new Response(body, { status });
    }) as unknown as typeof fetch;
  it("serves an empty page, and reads Collector Crypt once in five minutes", async () => {
    const calls: string[] = [];
    const first = await pullsPage("eionepiece_250", undefined, {
      fetchFn: answering(calls, empty),
      now: () => 0,
    });
    expect(first).toEqual({ items: [], nextCursor: undefined });
    const again = await pullsPage("eionepiece_250", undefined, {
      fetchFn: answering(calls, empty),
      now: () => 4 * 60_000,
    });
    expect(again?.items).toEqual([]);
    expect(calls).toHaveLength(1);
    let refresh: Promise<unknown> | undefined;
    await pullsPage("eionepiece_250", undefined, {
      fetchFn: answering(calls, empty),
      now: () => 5 * 60_000 + 1,
      background: (work) => {
        refresh = work;
      },
    });
    await refresh;
    expect(calls).toHaveLength(2);
  });

  it("keeps the empty page in the shared store for a fresh instance", async () => {
    const store = shared();
    const calls: string[] = [];
    await pullsPage("eionepiece_250", undefined, { fetchFn: answering(calls, empty), store, now: () => 0 });
    forgetPackPages();
    const page = await pullsPage("eionepiece_250", undefined, {
      fetchFn: answering(calls, empty),
      store,
      now: () => 60_000,
    });
    expect(page?.items).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("still refuses a body that is not a list, a refused answer, an empty list that says more follows or never says it succeeded, and a feed whose rows are all unreadable", async () => {
    for (const body of [
      "<html>busy</html>",
      JSON.stringify({ success: true, data: [], hasMore: true, nextCursor: "x" }),
      JSON.stringify({ data: [] }),
      JSON.stringify({ success: false, data: [] }),
      JSON.stringify({ success: true }),
      JSON.stringify({ success: true, data: [{ junk: true }] }),
    ]) {
      forgetPackPages();
      const calls: string[] = [];
      expect(
        await pullsPage("eionepiece_250", undefined, { fetchFn: answering(calls, body), now: () => 0 }),
      ).toBeUndefined();
      expect(calls).toHaveLength(1);
    }
  });

  it("keeps refusing an empty cards list", async () => {
    const calls: string[] = [];
    const body = JSON.stringify({ nfts: [], hasMore: false });
    expect(
      await packPage("eionepiece_250", undefined, { fetchFn: answering(calls, body), now: () => 0 }),
    ).toBeUndefined();
    expect(calls).toHaveLength(1);
  });
});

describe("pages kept for every instance (ticket 163: 40 of 200 loads answered 503)", () => {
  // Cloudflare runs many instances, each starting with nothing kept. A page one of them read is in the shared store.
  const counting = (calls: string[]) =>
    (async (url: string) => {
      calls.push(String(url));
      return new Response(nfts, { status: 200 });
    }) as unknown as typeof fetch;
  const spent: Limiter = { acquire: () => Promise.reject(new LimitBusy(300_000)) };

  it("a fresh instance serves the page another one read, without asking Collector Crypt", async () => {
    const store = shared();
    const calls: string[] = [];
    await packPage("onepiece_50", undefined, { fetchFn: counting(calls), store, now: () => 0 });
    forgetPackPages();
    const page = await packPage("onepiece_50", undefined, {
      fetchFn: counting(calls),
      store,
      now: () => 60_000,
    });
    expect(page?.items.length).toBeGreaterThan(0);
    expect(calls).toHaveLength(1);
  });

  it("a fresh instance with the budget spent serves the old copy another one read, and refreshes it behind", async () => {
    const store = shared();
    const calls: string[] = [];
    await pullsPage("onepiece_50", undefined, {
      fetchFn: (async () => new Response(winners)) as unknown as typeof fetch,
      store,
      now: () => 0,
    });
    forgetPackPages();
    const background: Promise<unknown>[] = [];
    const page = await pullsPage("onepiece_50", undefined, {
      fetchFn: counting(calls),
      limiter: spent,
      store,
      now: () => 3 * 3_600_000,
      background: (work) => void background.push(work),
    });
    expect(page?.items).toHaveLength(24);
    expect(background).toHaveLength(1);
    await Promise.all(background);
    expect(calls).toHaveLength(0);
  });
});

describe("a machine's verdict: the share of its pulls that we can hold", () => {
  const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
  const pack = { code: "m", odds };
  const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const winnersWith = (core: number, other: number, unstated = 0, pnft = 0) =>
    JSON.stringify({
      data: [
        ...Array.from({ length: core }, (_, i) => ({
          nft: { id: `c${i}`, nft_standard: "core", content: { metadata: { name: "x" } } },
        })),
        ...Array.from({ length: pnft }, (_, i) => ({
          nft: { id: `p${i}`, nft_standard: "pnft", content: { metadata: { name: "x" } } },
        })),
        ...Array.from({ length: other }, (_, i) => ({
          nft: { id: `n${i}`, nft_standard: "cnft-core", content: { metadata: { name: "x" } } },
        })),
        ...Array.from({ length: unstated }, (_, i) => ({
          nft: { id: `u${i}`, content: { metadata: { name: "x" } } },
        })),
      ],
    });
  const tierBody = (n: number) =>
    JSON.stringify({
      nfts: Array.from({ length: n }, (_, i) => ({ nft_address: `a${i}`, name: "x", rarity: "common" })),
      hasMore: false,
    });
  const service = (opts: { winners?: string; tier?: string; fail?: boolean }) => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(String(url));
      if (opts.fail) return new Response("", { status: 503 });
      if (String(url).includes("getAllWinners")) return new Response(opts.winners ?? "{}", { status: 200 });
      return new Response(opts.tier ?? tierBody(0), { status: 200 });
    }) as unknown as typeof fetch;
    return { fetchFn, urls };
  };
  const allCore: OwnersOf = async (addresses) => new Map(addresses.map((a) => [a, CORE_PROGRAM]));
  const noLimit = { acquire: async () => undefined };

  it("is decided by the last 50 pulls when at least 20 state their standard: one request", async () => {
    const svc = service({ winners: winnersWith(48, 2) });
    const v = await machineVerdict(pack, {
      fetchFn: svc.fetchFn,
      owners: allCore,
      limiter: noLimit,
      now: () => 1,
    });
    expect(v).toEqual({ shown: true, share: 0.96, method: "pulls", compressedOnly: true });
    expect(svc.urls).toHaveLength(1);
    expect(svc.urls[0]).toContain("/api/getAllWinners?packType=m&count=50");
  });

  it("hides a machine under 90%", async () => {
    const svc = service({ winners: winnersWith(43, 7) });
    expect(
      await machineVerdict(
        { ...pack, code: "m2" },
        { fetchFn: svc.fetchFn, owners: allCore, limiter: noLimit, now: () => 1 },
      ),
    ).toMatchObject({ shown: false, share: 0.86 });
  });

  describe("a pNFT pull in the winners feed", () => {
    const mixedOwners: OwnersOf = async (addresses) =>
      new Map(addresses.map((a) => [a, Number(a.slice(1)) < 10 ? token : CORE_PROGRAM]));

    it("is not a Card we can hold while pNFT loans are off: 43 Core and 7 pNFT of the last 50 is 86%, hidden", async () => {
      const svc = service({ winners: winnersWith(43, 0, 0, 7) });
      expect(
        await machineVerdict(
          { ...pack, code: "m-pnft-off" },
          { fetchFn: svc.fetchFn, owners: allCore, limiter: noLimit, now: () => 1 },
        ),
      ).toEqual({ shown: false, share: 0.86, method: "pulls" });
    });

    it("hides a pack whose pulls are all pNFT while pNFT loans are off", async () => {
      const svc = service({ winners: winnersWith(0, 0, 0, 50) });
      expect(
        await machineVerdict(
          { ...pack, code: "m-pnft-all-off" },
          { fetchFn: svc.fetchFn, owners: allCore, limiter: noLimit, now: () => 1, pnftEnabled: false },
        ),
      ).toMatchObject({ shown: false, share: 0 });
    });

    it("counts when loans are on and the tier sample found pNFTs of this pack under the accepted rule set", async () => {
      const svc = service({ winners: winnersWith(43, 0, 0, 7), tier: tierBody(100) });
      const v = await machineVerdict(
        { ...pack, code: "m-pnft-on" },
        {
          fetchFn: svc.fetchFn,
          owners: mixedOwners,
          pnftSupported: async (mints) => new Set(mints),
          limiter: noLimit,
          now: () => 1,
          pnftEnabled: true,
        },
      );
      expect(v).toEqual({ shown: true, share: 1, method: "pulls" });
      expect(svc.urls.filter((u) => u.includes("rarity="))).toHaveLength(4);
    });

    it("does not count when loans are on but the tier sample found none under the accepted rule set", async () => {
      const svc = service({ winners: winnersWith(43, 0, 0, 7), tier: tierBody(100) });
      const v = await machineVerdict(
        { ...pack, code: "m-pnft-unconfirmed" },
        {
          fetchFn: svc.fetchFn,
          owners: mixedOwners,
          pnftSupported: async () => new Set(),
          limiter: noLimit,
          now: () => 1,
          pnftEnabled: true,
        },
      );
      expect(v).toMatchObject({ shown: false, share: 0.86 });
    });

    it("keeps the $250 Pokémon pack eligible and warns without a rate for the compressed pull", async () => {
      const svc = service({ winners: winnersWith(0, 1, 31, 3), tier: tierBody(100) });
      const verdict = await machineVerdict(pack, {
        fetchFn: svc.fetchFn,
        owners: mixedOwners,
        pnftSupported: async (mints) => new Set(mints),
        limiter: noLimit,
        pnftEnabled: true,
      });
      expect(verdict).toMatchObject({ shown: true, method: "odds", unsupportedObserved: true });
      expect(verdict?.share).toBeUndefined();
    });

    it("does not turn missing pNFT rule-set evidence into an observed unsupported pull", async () => {
      const svc = service({ winners: winnersWith(0, 0, 32, 3), tier: tierBody(100) });
      const v = await machineVerdict(pack, {
        fetchFn: svc.fetchFn,
        owners: allCore,
        limiter: noLimit,
        pnftEnabled: true,
      });
      expect(v).toEqual({ shown: true, share: 1, method: "odds" });
    });

    it("keeps one verdict per pack and per setting, so switching loans on is not answered from a day-old verdict", async () => {
      const svc = service({ winners: winnersWith(0, 0, 0, 50), tier: tierBody(100) });
      const deps = {
        fetchFn: svc.fetchFn,
        owners: mixedOwners,
        pnftSupported: async (mints: string[]) => new Set(mints),
        limiter: noLimit,
        now: () => 1,
      };
      const off = await machineVerdict({ ...pack, code: "m-pnft-switch" }, { ...deps, pnftEnabled: false });
      const on = await machineVerdict({ ...pack, code: "m-pnft-switch" }, { ...deps, pnftEnabled: true });
      expect(off?.shown).toBe(false);
      expect(on?.shown).toBe(true);
    });
  });

  it("still hides a machine whose pulls are compressed NFTs: 43 supported and 7 cnft-core is 86%", async () => {
    const svc = service({ winners: winnersWith(43, 7) });
    expect(
      await machineVerdict(
        { ...pack, code: "m-cnft" },
        { fetchFn: svc.fetchFn, owners: allCore, limiter: noLimit, now: () => 1 },
      ),
    ).toMatchObject({ shown: false, share: 0.86 });
  });

  it("counts a token-program card in a tier sample only when its Metadata makes it a pNFT we accept", async () => {
    const svc = service({ winners: winnersWith(0, 0, 40), tier: tierBody(100) });
    const owners: OwnersOf = async (addresses) =>
      new Map(addresses.map((a) => [a, Number(a.slice(1)) < 10 ? token : CORE_PROGRAM]));
    const asked: string[][] = [];
    const none = await machineVerdict(
      { ...pack, code: "m-tok-none" },
      {
        fetchFn: svc.fetchFn,
        owners,
        pnftSupported: async (mints) => {
          asked.push(mints);
          return new Set();
        },
        limiter: noLimit,
        now: () => 1,
        pnftEnabled: true,
      },
    );
    expect(none?.share).toBeCloseTo(0.9, 6);
    expect(asked[0]).toHaveLength(10);
    const accepted = await machineVerdict(
      { ...pack, code: "m-tok-all" },
      {
        fetchFn: svc.fetchFn,
        owners,
        pnftSupported: async (mints) => new Set(mints),
        limiter: noLimit,
        now: () => 1,
        pnftEnabled: true,
      },
    );
    expect(accepted?.share).toBeCloseTo(1, 6);
  });

  it("falls back to the tier samples when too few pulls state their standard: winners plus four tiers, read on chain", async () => {
    const svc = service({ winners: winnersWith(2, 0, 30), tier: tierBody(100) });
    const owners: OwnersOf = async (addresses) => new Map(addresses.map((a) => [a, CORE_PROGRAM]));
    const v = await machineVerdict(
      { ...pack, code: "m3" },
      { fetchFn: svc.fetchFn, owners, limiter: noLimit, now: () => 1 },
    );
    expect(v).toEqual({ shown: true, share: 1, method: "odds" });
    expect(svc.urls).toHaveLength(5);
    expect(
      svc.urls
        .filter((u) => u.includes("rarity="))
        .map((u) => u.match(/rarity=(\w+)/)?.[1])
        .sort(),
    ).toEqual(["common", "epic", "rare", "uncommon"]);
  });

  it("weights the tier samples by the published odds", async () => {
    const svc = service({ winners: winnersWith(0, 0, 40), tier: tierBody(100) });
    const owners: OwnersOf = async (addresses) =>
      new Map(addresses.map((a) => [a, a === "a0" ? token : CORE_PROGRAM]));
    const v = await machineVerdict(
      { ...pack, code: "m4" },
      { fetchFn: svc.fetchFn, owners, pnftSupported: async () => new Set(), limiter: noLimit, now: () => 1 },
    );
    expect(v?.method).toBe("odds");
    expect(v?.share).toBeCloseTo(0.99, 6);
  });

  it("says unknown, not hidden, when the service cannot be read, and remembers nothing", async () => {
    const svc = service({ fail: true });
    expect(
      await machineVerdict(
        { ...pack, code: "m5" },
        { fetchFn: svc.fetchFn, owners: allCore, limiter: noLimit, now: () => 1 },
      ),
    ).toBeUndefined();
    const ok = service({ winners: winnersWith(50, 0) });
    expect(
      await machineVerdict(
        { ...pack, code: "m5" },
        { fetchFn: ok.fetchFn, owners: allCore, limiter: noLimit, now: () => 2 },
      ),
    ).toMatchObject({ shown: true });
  });

  it("says unknown when the chain cannot be read for a machine that needs the tier samples", async () => {
    const svc = service({ winners: winnersWith(0, 0, 30), tier: tierBody(100) });
    const failing: OwnersOf = async () => {
      throw new Error("rpc down");
    };
    expect(
      await machineVerdict(
        { ...pack, code: "m6" },
        { fetchFn: svc.fetchFn, owners: failing, limiter: noLimit, now: () => 1 },
      ),
    ).toBeUndefined();
  });

  it("keeps a verdict for a day without asking again", async () => {
    const svc = service({ winners: winnersWith(50, 0) });
    const t = 1_000_000;
    await machineVerdict(
      { ...pack, code: "m7" },
      { fetchFn: svc.fetchFn, owners: allCore, limiter: noLimit, now: () => t },
    );
    await machineVerdict(
      { ...pack, code: "m7" },
      { fetchFn: svc.fetchFn, owners: allCore, limiter: noLimit, now: () => t + 23 * 3_600_000 },
    );
    expect(svc.urls).toHaveLength(1);
  });

  it("after a day serves the old verdict at once and refreshes in the background; a failed refresh keeps it", async () => {
    const t = 5_000_000;
    const first = service({ winners: winnersWith(50, 0) });
    await machineVerdict(
      { ...pack, code: "m8" },
      { fetchFn: first.fetchFn, owners: allCore, limiter: noLimit, now: () => t },
    );
    const down = service({ fail: true });
    const refreshes: Promise<unknown>[] = [];
    const stale = await machineVerdict(
      { ...pack, code: "m8" },
      {
        fetchFn: down.fetchFn,
        owners: allCore,
        limiter: noLimit,
        now: () => t + 25 * 3_600_000,
        background: (p) => void refreshes.push(p),
      },
    );
    expect(stale).toMatchObject({ shown: true, share: 1 });
    await Promise.all(refreshes);
    expect(down.urls.length).toBeGreaterThan(0);
    const again = await machineVerdict(
      { ...pack, code: "m8" },
      {
        fetchFn: down.fetchFn,
        owners: allCore,
        limiter: noLimit,
        now: () => t + 25 * 3_600_000 + 1,
        background: (p) => void refreshes.push(p),
      },
    );
    expect(again).toMatchObject({ shown: true });
  });

  it("with pNFT lending off, pNFT pulls count as unsupported but not as compressed, so no standard is named", async () => {
    const svc = service({ winners: winnersWith(30, 0, 0, 20) });
    const v = await machineVerdict(pack, {
      fetchFn: svc.fetchFn,
      owners: allCore,
      limiter: noLimit,
      now: () => 1,
      pnftEnabled: false,
    });
    expect(v).toMatchObject({ method: "pulls", share: 0.6 });
    expect(v?.compressedOnly).toBeUndefined();
    const mixed = service({ winners: winnersWith(30, 3, 0, 17) });
    const m = await machineVerdict(
      { ...pack, code: "mixed" },
      { fetchFn: mixed.fetchFn, owners: allCore, limiter: noLimit, now: () => 1, pnftEnabled: false },
    );
    expect(m?.compressedOnly).toBeUndefined();
  });

  it("counts the standards of the winners feed, ignoring unstated pulls", () => {
    expect(parsePullCounts(winnersWith(3, 2, 4, 5))).toEqual({
      supported: 3,
      pnft: 5,
      legacy: 0,
      unsupported: 2,
      compressed: 2,
      compressedLendable: 2,
      unknown: 4,
    });
    expect(parsePullCounts("not json")).toBeUndefined();
  });

  it("reads the real devnet winners response: 20 stated Core, 4 unstated", () => {
    expect(parsePullCounts(winners)).toEqual({
      supported: 20,
      pnft: 0,
      legacy: 0,
      unsupported: 0,
      unknown: 4,
    });
  });
});

describe("reading accounts in batches", () => {
  it("splits 400 addresses into four calls of 100, leaving duplicates out", () => {
    const list = Array.from({ length: 400 }, (_, i) => `a${i}`);
    const batches = batchesOf([...list, "a0", "a1"]);
    expect(batches.map((b) => b.length)).toEqual([100, 100, 100, 100]);
  });
  it("gives one short batch for a short list and none for an empty one", () => {
    expect(batchesOf(["x", "y"])).toEqual([["x", "y"]]);
    expect(batchesOf([])).toEqual([]);
  });
});

describe("What's inside leaves out Collector Crypt's devnet test Cards (QA P7)", () => {
  const body = JSON.stringify({
    nfts: [
      { nft_address: "a", name: "500", insured_value: 500 },
      { nft_address: "b", name: "500 cnft", insured_value: 500 },
      { nft_address: "c", name: "Some Card CNFT", insured_value: 5 },
      { nft_address: "d", name: "2025 #083 Charcadet PSA 8", insured_value: 13 },
      { nft_address: "e", name: "Pikachu 500", insured_value: 9 },
    ],
    hasMore: true,
    nextCursor: "n2",
  });
  it("drops names of only digits or ending in cnft, keeps the cursor and every other Card", async () => {
    const { parseListedCards } = await import("../src/server/packCards");
    const page = parseListedCards(body);
    expect(page.items.map((i) => i.address)).toEqual(["d", "e"]);
    expect(page.nextCursor).toBe("n2");
  });
  it('keeps every Card on mainnet, where a Card named "151" is real', async () => {
    const { parseListedCards } = await import("../src/server/packCards");
    const page = parseListedCards(body, "mainnet");
    expect(page.items.map((i) => i.address)).toEqual(["a", "b", "c", "d", "e"]);
    expect(parseListedCards(body, "devnet").items.map((i) => i.address)).toEqual(["d", "e"]);
  });
  it("the page a pack serves is filtered", async () => {
    const { packPage } = await import("../src/server/packCards");
    const page = await packPage("pokemon_25", undefined, {
      fetchFn: (async () => new Response(body)) as unknown as typeof fetch,
    });
    expect(page?.items.map((i) => i.address)).toEqual(["d", "e"]);
  });
});

it("keeps a blank insured value unknown while preserving a reported zero", () => {
  const page = parsePackCards(
    JSON.stringify({
      nfts: [
        { id: "a", name: "Charizard", insured_value: " " },
        { id: "b", name: "Pikachu", insured_value: "0" },
      ],
    }),
  );
  expect(page.items.map((card) => card.insuredValue)).toEqual([undefined, 0]);
});
