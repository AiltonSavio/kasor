import { describe, expect, it } from "vitest";
import { fixtureAnswer } from "@/app/dev/fixtureFetch";
import type { Pack } from "../src/lib/packs";

const pack = { code: "onepiece_50", name: "One Piece Pack" } as Pack;
const loaded = [pack];

describe("the token and wallet fixtures", () => {
  it("answers with the supplied catalogue and empty related lists", () => {
    expect(fixtureAnswer("/api/packs", loaded)).toEqual({ json: { packs: loaded } });
    expect(fixtureAnswer("/api/packs/onepiece_50?view=cards", loaded)).toEqual({ json: { items: [] } });
    expect(fixtureAnswer("/api/split/prices?machine=onepiece_50", loaded)).toEqual({
      json: { questions: [] },
    });
    expect(fixtureAnswer("/api/split/list", loaded)).toEqual({ json: { splits: [] } });
    expect(fixtureAnswer("/api/pm/markets", loaded)).toEqual({ json: { markets: [] } });
  });

  it("gives a wallet no purchases, no USDC, no SOL and nothing to collect", () => {
    expect(fixtureAnswer("/api/purchases?wallet=W1&network=devnet", loaded)).toEqual({
      json: { network: "devnet", wallet: "W1", seq: 0, purchases: [] },
    });
    const rpc = (method: string) =>
      fixtureAnswer(
        "https://api.devnet.solana.com",
        loaded,
        JSON.stringify({ jsonrpc: "2.0", id: 7, method }),
      );
    expect(rpc("getBalance")).toEqual({
      json: { jsonrpc: "2.0", id: 7, result: { context: { slot: 1 }, value: 0 } },
    });
    expect(rpc("getAccountInfo")).toEqual({
      json: { jsonrpc: "2.0", id: 7, result: { context: { slot: 1 }, value: null } },
    });
    expect(rpc("sendTransaction")).toBeUndefined();
  });

  it("leaves the app's own files and pages to the server", () => {
    expect(fixtureAnswer("/_next/static/chunks/app.js", loaded)).toBeUndefined();
    expect(fixtureAnswer("/packs/onepiece_50?_rsc=1", loaded)).toBeUndefined();
  });
});
