import { describe, expect, it, vi } from "vitest";
import type { Market } from "../src/lib/pm/market";
import { worldAddress } from "../src/lib/pm/outside";
import { answerWorld } from "../src/server/worldAnswer";

const market = (id: string): Market => ({
  market: worldAddress(id),
  creator: "world",
  mint: "",
  title: "Will the Lakers beat the Thunder?",
  start: 0,
  end: 10,
  last: 0,
  liquidity: 0,
  yes: 0,
  no: 0,
  winner: 0,
  outside: { venue: "world", simulated: true, kind: "nba", marketId: id, yesUsd: 490_000, noUsd: 520_000 },
});
const load = async () => [market("a-0"), market("b-0")];

describe("what the World preview route answers (ticket 171)", () => {
  it("lists the open markets, and no result when none is asked for", async () => {
    const read = vi.fn();
    const body = await answerWorld(new URL("http://x/api/pm/world"), { network: "devnet", load, read });
    expect(body.markets.map((m) => m.market)).toEqual(["world:a-0", "world:b-0"]);
    expect(body.results).toEqual({});
    expect(read).not.toHaveBeenCalled();
  });

  it("answers the result of each market asked for that the list no longer holds", async () => {
    const read = vi.fn(async (id: string) => (id === "z-0" ? ("yes" as const) : null));
    const url = new URL("http://x/api/pm/world?ids=z-0,y-0,a-0");
    const body = await answerWorld(url, { network: "devnet", load, read });
    expect(body.results).toEqual({ "z-0": "yes", "y-0": null, "a-0": null });
    expect(read.mock.calls.map((c) => c[0])).toEqual(["z-0", "y-0"]);
  });

  it("ignores an id that is not a market id, and asks for no more than twelve", async () => {
    const read = vi.fn(async () => null);
    const ids = ["not valid", ...Array.from({ length: 20 }, (_, i) => `m-${i}`)].join(",");
    await answerWorld(new URL(`http://x/api/pm/world?ids=${encodeURIComponent(ids)}`), {
      network: "devnet",
      load,
      read,
    });
    expect(read).toHaveBeenCalledTimes(12);
  });

  it("lists nothing on mainnet, where World has no preview", async () => {
    const read = vi.fn();
    const body = await answerWorld(new URL("http://x/api/pm/world?ids=a-0"), {
      network: "mainnet",
      load: vi.fn(),
      read,
    });
    expect(body).toEqual({ markets: [], results: {} });
    expect(read).not.toHaveBeenCalled();
  });
});
