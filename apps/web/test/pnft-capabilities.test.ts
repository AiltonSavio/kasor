// `pnft` in the capabilities answer follows what the Attestor will really do: true only when pNFT loans are on, the rule set's
// latest revision is the reviewed one, the deployed cc_buyback is the tested one and the Attestor's own dependencies build.
// Otherwise pNFT packs are not offered as borrowable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET } from "../../service/test/pnft-fixtures";
import { NOW, world } from "../../service/test/support";
import machines from "./fixtures/machines-devnet-2026-11-22.json";
import { deployCcBuyback, ELF, hashOf } from "./helpers/cc-buyback";

const hoisted = vi.hoisted(() => ({
  world: undefined as unknown,
  tableProblem: undefined as string | undefined,
  ruleSetReads: 0,
  ruleSetFails: 0,
}));

vi.mock("@card-margin/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@card-margin/service")>();
  const support = await import("../../service/test/support");
  return {
    ...original,
    loadSigner: async () => ({ signer: (hoisted.world as { attestor: unknown }).attestor, looseMode: false }),
    loadLookupTable: async () => ({}),
    loadOurPnftTable: async () => {
      if (hoisted.tableProblem) throw new original.TableError(hoisted.tableProblem);
      return {};
    },
    createChain: () => {
      const chain = support.fakeChain((hoisted.world as { state: never }).state);
      return {
        ...chain,
        getAccount: async (a: string) => {
          if (a === FOUNDATION_RULE_SET_ADDRESS) {
            hoisted.ruleSetReads++;
            if (hoisted.ruleSetFails > 0) {
              hoisted.ruleSetFails--;
              throw new Error("rpc down");
            }
          }
          return chain.getAccount(a as never);
        },
      };
    },
  };
});

const { attestorCapabilities, resetAttestorDepsForTests } = await import("../src/server/attestor");
const { listPacks, forgetPackList } = await import("../src/server/packs");
const { forgetPackPages } = await import("../src/server/packCards");

const TABLE = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";
const env = (over: Record<string, string> = {}) => ({
  ALLOWED_PLAYERS: "*",
  CC_ALLOWANCE_CHECK: "off",
  ATTESTOR_KEY_FILE: "/not/read.json",
  PNFT_REVIEWED_RULE_SET_REVISION: "2",
  PNFT_LOOKUP_TABLE: TABLE,
  CC_BUYBACK_PROGRAM_HASH: hashOf(ELF),
  ALERT_WEBHOOK_URL: "https://hooks.example.com/caps",
  ...over,
});
const KEYS = Object.keys(env());
let saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const w = await world();
  deployCcBuyback(w.state);
  w.state.accounts.set(FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET);
  hoisted.world = w;
  hoisted.tableProblem = undefined;
  hoisted.ruleSetReads = 0;
  hoisted.ruleSetFails = 0;
  resetAttestorDepsForTests();
  forgetPackList();
  forgetPackPages();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
});
afterEach(() => {
  vi.useRealTimers();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.restoreAllMocks();
});

const use = (over: Record<string, string> = {}) => Object.assign(process.env, env(over));

describe("capabilities pnft", () => {
  it("is true, with the table's address, when everything holds", async () => {
    use();
    expect(await attestorCapabilities()).toEqual({
      email: false,
      borrowing: true,
      pnft: true,
      legacy: false,
      pnftTable: TABLE,
    });
  });

  it("is false when the rule set's latest revision is not the reviewed one", async () => {
    use({ PNFT_REVIEWED_RULE_SET_REVISION: "3" });
    // the table is still named: an exit on a Loan already open needs it, whether or not new lending is open
    expect(await attestorCapabilities()).toEqual({
      email: false,
      borrowing: true,
      pnft: false,
      legacy: false,
      pnftTable: TABLE,
    });
  });

  it("keeps a definite no for its lifetime: a moved revision is not read again on the next ask", async () => {
    use({ PNFT_REVIEWED_RULE_SET_REVISION: "3" });
    expect((await attestorCapabilities()).pnft).toBe(false);
    const afterFirst = hoisted.ruleSetReads;
    expect(afterFirst).toBeGreaterThan(0);
    expect((await attestorCapabilities()).pnft).toBe(false);
    expect(hoisted.ruleSetReads).toBe(afterFirst);
  });

  it("never keeps an unknown: a failed read answers false now and is read again at once", async () => {
    use();
    hoisted.ruleSetFails = 1;
    expect((await attestorCapabilities()).pnft).toBe(false);
    const afterFailure = hoisted.ruleSetReads;
    expect((await attestorCapabilities()).pnft).toBe(true);
    expect(hoisted.ruleSetReads).toBeGreaterThan(afterFailure);
  });

  it("is false while the deployed cc_buyback differs from the tested one", async () => {
    use({ CC_BUYBACK_PROGRAM_HASH: hashOf(new Uint8Array([9, 9, 9])) });
    expect(await attestorCapabilities()).toEqual({
      email: false,
      borrowing: true,
      pnft: false,
      legacy: false,
      pnftTable: TABLE,
    });
  });

  it("is false, with no table, when the table is not ours, since no exit could use it either", async () => {
    use();
    hoisted.tableProblem = "our lookup table has an authority";
    const out = await attestorCapabilities();
    expect(out.pnft).toBe(false);
    expect(out).not.toHaveProperty("pnftTable");
  });

  it("names the table with the gate off, and when the gate's settings do not parse, while it is set and sound", async () => {
    use();
    delete process.env.PNFT_REVIEWED_RULE_SET_REVISION;
    expect(await attestorCapabilities()).toEqual({
      email: false,
      borrowing: true,
      pnft: false,
      legacy: false,
      pnftTable: TABLE,
    });
    resetAttestorDepsForTests();
    use({ ALLOWED_PLAYERS: "everyone" });
    expect(await attestorCapabilities()).toMatchObject({ borrowing: false, pnft: false, pnftTable: TABLE });
  });
});

describe("a pack of pNFTs while pNFTs cannot be lent against", () => {
  const winners = JSON.stringify({
    data: Array.from({ length: 50 }, (_, i) => ({
      nft: { id: `p${i}`, nft_standard: "pnft", content: { metadata: { name: "x" } } },
    })),
  });
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/api/machines"))
      return new Response(JSON.stringify({ ...machines, machines: machines.machines.slice(0, 6) }), {
        status: 200,
      });
    if (String(url).includes("getAllWinners")) return new Response(winners, { status: 200 });
    if (String(url).includes("/api/getNfts"))
      return new Response(JSON.stringify({ nfts: [], hasMore: false }), { status: 200 });
    const { packType } = JSON.parse(String(init?.body)) as { packType: string };
    return new Response(JSON.stringify({ memo: `cc-${packType}`, transaction: "AAAA" }), { status: 200 });
  }) as unknown as typeof fetch;

  for (const [why, over] of [
    ["the reviewed revision has moved", { PNFT_REVIEWED_RULE_SET_REVISION: "3" }],
    ["the deployed cc_buyback differs", { CC_BUYBACK_PROGRAM_HASH: hashOf(new Uint8Array([9, 9, 9])) }],
  ] as const) {
    it(`are not offered when ${why}`, async () => {
      use(over);
      expect(await listPacks({ fetchFn, now: () => 5_000_000_000 })).toEqual([]);
    });
  }

  it("are not offered when the Attestor's dependencies cannot be built", async () => {
    use();
    hoisted.tableProblem = "our lookup table has an authority";
    expect(await listPacks({ fetchFn, now: () => 6_000_000_000 })).toEqual([]);
  });
});
