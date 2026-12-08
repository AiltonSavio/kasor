import { beforeEach, describe, expect, it } from "vitest";
import { CORE_PROGRAM } from "../src/lib/config";
import { forgetPackPages, machineVerdict, type OwnersOf } from "../src/server/packCards";

beforeEach(() => forgetPackPages());

const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
const winnersWith = (core: number, compressed: number) =>
  JSON.stringify({
    data: [
      ...Array.from({ length: core }, (_, i) => ({ nft: { id: `c${i}`, nft_standard: "core" } })),
      ...Array.from({ length: compressed }, (_, i) => ({ nft: { id: `z${i}`, nft_standard: "cnft-core" } })),
    ],
  });
const fetchFn = (winners: string) =>
  (async (url: string) =>
    new Response(
      String(url).includes("getAllWinners") ? winners : JSON.stringify({ nfts: [], hasMore: false }),
      {
        status: 200,
      },
    )) as unknown as typeof fetch;
const deps = (winners: string) => ({
  fetchFn: fetchFn(winners),
  owners: (async (addresses) => new Map(addresses.map((a) => [a, CORE_PROGRAM]))) as OwnersOf,
  limiter: { acquire: async () => undefined },
  now: () => 1,
});
const pack = (code: string) => ({ code, odds });

describe("a machine whose pulls include compressed Cards", () => {
  it("does not count them while compressed lending is off: 43 Core and 7 compressed of 50 is 86%, hidden", async () => {
    expect(await machineVerdict(pack("z-off"), deps(winnersWith(43, 7)))).toMatchObject({
      shown: false,
      share: 0.86,
      method: "pulls",
    });
  });

  it("counts only the kind the Attestor lends against, cnft-core: 40 Core, 7 cnft-core and 3 of another is 94%", async () => {
    const winners = JSON.stringify({
      data: [
        ...JSON.parse(winnersWith(40, 7)).data,
        ...Array.from({ length: 3 }, (_, i) => ({ nft: { id: `o${i}`, nft_standard: "cnft-v1" } })),
      ],
    });
    expect(
      await machineVerdict(pack("z-kinds"), { ...deps(winners), compressedEnabled: true }),
    ).toMatchObject({ share: 0.94, method: "pulls" });
  });

  it("counts them once compressed lending is on, and keeps the two verdicts apart", async () => {
    expect(
      await machineVerdict(pack("z-on"), { ...deps(winnersWith(43, 7)), compressedEnabled: true }),
    ).toMatchObject({ shown: true, share: 1, method: "pulls" });
    const on = await machineVerdict(pack("z-note"), { ...deps(winnersWith(43, 7)), compressedEnabled: true });
    expect(on).not.toHaveProperty("compressedOnly");
    expect(await machineVerdict(pack("z-on"), deps(winnersWith(43, 7)))).toMatchObject({ share: 0.86 });
  });
});
