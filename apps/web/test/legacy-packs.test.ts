// Pack borrowability with legacy NFT pulls (Collector Crypt's `nft` standard): they count as Cards we can hold only while the
// Attestor lends against them and the tier sample found such Cards in the pack; with lending off (the default) they are
// pulls the app cannot borrow against, as before.
import { beforeEach, describe, expect, it } from "vitest";
import { CORE_PROGRAM } from "../src/lib/config";
import { forgetPackPages, machineVerdict, type OwnersOf, parsePullCounts } from "../src/server/packCards";

beforeEach(() => forgetPackPages());

const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const winnersWith = (core: number, legacy: number, pnft = 0) =>
  JSON.stringify({
    data: [
      ...Array.from({ length: core }, (_, i) => ({ nft: { id: `c${i}`, nft_standard: "core" } })),
      ...Array.from({ length: pnft }, (_, i) => ({ nft: { id: `p${i}`, nft_standard: "pnft" } })),
      ...Array.from({ length: legacy }, (_, i) => ({ nft: { id: `l${i}`, nft_standard: "nft" } })),
    ],
  });
const tierBody = (n: number) =>
  JSON.stringify({
    nfts: Array.from({ length: n }, (_, i) => ({ nft_address: `a${i}`, name: "x", rarity: "common" })),
    hasMore: false,
  });
const service = (winners: string, tier = tierBody(0)) => {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(String(url));
    return new Response(String(url).includes("getAllWinners") ? winners : tier, { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, urls };
};
const noLimit = { acquire: async () => undefined };
const allCore: OwnersOf = async (addresses) => new Map(addresses.map((a) => [a, CORE_PROGRAM]));
const mixedOwners: OwnersOf = async (addresses) =>
  new Map(addresses.map((a) => [a, Number(a.slice(1)) < 10 ? token : CORE_PROGRAM]));

describe("the winners feed's legacy pulls", () => {
  it("counts the feed's `nft` standard apart from Core, pNFT and the rest", () => {
    expect(parsePullCounts(winnersWith(40, 6, 4))).toMatchObject({
      supported: 40,
      legacy: 6,
      pnft: 4,
      unsupported: 0,
    });
  });
});

describe("a machine whose pulls include legacy NFTs", () => {
  const pack = (code: string) => ({ code, odds });

  it("does not count them while legacy lending is off: 43 Core and 7 legacy of the last 50 is 86%, hidden", async () => {
    const svc = service(winnersWith(43, 7));
    expect(
      await machineVerdict(pack("l-off"), {
        fetchFn: svc.fetchFn,
        owners: allCore,
        limiter: noLimit,
        now: () => 1,
      }),
    ).toEqual({ shown: false, share: 0.86, method: "pulls" });
    expect(svc.urls).toHaveLength(1);
  });

  it("does not count them with only pNFT lending on either: the two switches are separate", async () => {
    const svc = service(winnersWith(43, 7));
    const v = await machineVerdict(pack("l-pnft-only"), {
      fetchFn: svc.fetchFn,
      owners: allCore,
      limiter: noLimit,
      now: () => 1,
      pnftEnabled: true,
    });
    expect(v).toMatchObject({ shown: false, share: 0.86 });
  });

  it("counts them when lending is on and the tier sample found legacy Cards of this pack", async () => {
    const svc = service(winnersWith(43, 7), tierBody(100));
    const v = await machineVerdict(pack("l-on"), {
      fetchFn: svc.fetchFn,
      owners: mixedOwners,
      legacySupported: async (mints) => new Set(mints),
      limiter: noLimit,
      now: () => 1,
      legacyEnabled: true,
    });
    expect(v).toEqual({ shown: true, share: 1, method: "pulls" });
    expect(svc.urls.filter((u) => u.includes("rarity="))).toHaveLength(4);
  });

  it("does not count them when lending is on but the sample found none the program accepts", async () => {
    const svc = service(winnersWith(43, 7), tierBody(100));
    const v = await machineVerdict(pack("l-unconfirmed"), {
      fetchFn: svc.fetchFn,
      owners: mixedOwners,
      legacySupported: async () => new Set(),
      limiter: noLimit,
      now: () => 1,
      legacyEnabled: true,
    });
    expect(v).toMatchObject({ shown: false, share: 0.86, includesUnconfirmed: true });
  });

  it("counts legacy and pNFT pulls each by its own evidence", async () => {
    const svc = service(winnersWith(40, 5, 5), tierBody(100));
    const v = await machineVerdict(pack("l-both"), {
      fetchFn: svc.fetchFn,
      owners: mixedOwners,
      pnftSupported: async () => new Set(),
      legacySupported: async (mints) => new Set(mints),
      limiter: noLimit,
      now: () => 1,
      pnftEnabled: true,
      legacyEnabled: true,
    });
    // the 5 unconfirmed pNFT pulls stay out: 45 of 50
    expect(v).toMatchObject({ shown: true, share: 0.9, method: "pulls" });
  });

  it("keeps one verdict per pack and per setting, so switching legacy lending on is not answered from a day-old verdict", async () => {
    const svc = service(winnersWith(0, 50), tierBody(100));
    const deps = {
      fetchFn: svc.fetchFn,
      owners: mixedOwners,
      legacySupported: async (mints: string[]) => new Set(mints),
      limiter: noLimit,
      now: () => 1,
    };
    const off = await machineVerdict(pack("l-switch"), { ...deps, legacyEnabled: false });
    const on = await machineVerdict(pack("l-switch"), { ...deps, legacyEnabled: true });
    expect(off?.shown).toBe(false);
    expect(on?.shown).toBe(true);
  });
});
