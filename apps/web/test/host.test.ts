import { describe, expect, it } from "vitest";
import type { DripAsk } from "../src/server/drip";
import { type Bindings, sharedObjects } from "../src/server/host";

const ASK: DripAsk = { wallet: "W", ip: "1.1.1.1", at: 1, perIpPerHour: 5, perDay: 100 };

function request(name: string, log: string[]): Bindings {
  const namespace = (kind: string) => ({
    idFromName: (id: string) => id,
    get: (id: unknown) => ({
      hit: async () => {
        log.push(`${name} ${kind} ${id} hit`);
        return { ok: true as const };
      },
      reserve: async () => {
        log.push(`${name} ${kind} ${id} reserve`);
        return "reserved" as const;
      },
      release: async () => void log.push(`${name} ${kind} ${id} release`),
      read: async () => {
        log.push(`${name} ${kind} ${id} read`);
        return {};
      },
      record: async () => void log.push(`${name} ${kind} ${id} record`),
    }),
  });
  return {
    RATE_LIMIT: namespace("limit"),
    DRIP_LEDGER: namespace("ledger"),
    PACK_PROBES: namespace("probes"),
  };
}

describe("the host's shared objects", () => {
  it("are none off Cloudflare", () => {
    expect(sharedObjects(() => undefined)).toBeUndefined();
    expect(sharedObjects(() => ({}))).toBeUndefined();
  });

  it("are asked of the request that is running, never one kept from an earlier request", async () => {
    const log: string[] = [];
    let current = request("first", log);
    const kept = sharedObjects(() => current);
    await kept?.drip?.reserve(ASK);
    current = request("second", log);
    await kept?.drip?.reserve(ASK);
    await kept?.drip?.release(ASK);
    expect(log).toEqual([
      "first ledger drip reserve",
      "second ledger drip reserve",
      "second ledger drip release",
    ]);
  });

  it("count each limiter key in its own object", async () => {
    const log: string[] = [];
    await sharedObjects(() => request("r", log))?.limit("attest-ip:203.0.113.7", { windowMs: 1, max: 1 });
    expect(log).toEqual(["r limit attest-ip:203.0.113.7 hit"]);
  });

  it("have no drip ledger and no pack probes where the Worker has none (mainnet)", () => {
    const { RATE_LIMIT } = request("r", []);
    expect(sharedObjects(() => ({ RATE_LIMIT }))?.drip).toBeUndefined();
    expect(sharedObjects(() => ({ RATE_LIMIT }))?.probes).toBeUndefined();
  });

  it("keep the pack probes in one object, asked of the request that is running (ticket 166)", async () => {
    const log: string[] = [];
    let current = request("first", log);
    const kept = sharedObjects(() => current);
    await kept?.probes?.read();
    current = request("second", log);
    await kept?.probes?.record("pokemon_50", { rippable: true, at: 1 });
    expect(log).toEqual(["first probes probes read", "second probes probes record"]);
  });
});
