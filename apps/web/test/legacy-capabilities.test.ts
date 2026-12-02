// `legacy` in the capabilities answer follows what the Attestor will really do: true only when borrowing is on, the gate's
// LEGACY_NFT_ENABLED is on, the deployed cc_buyback is the tested one and our lookup table is set and sound. Off by default.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, world } from "../../service/test/support";
import { deployCcBuyback, ELF, hashOf } from "./helpers/cc-buyback";

const hoisted = vi.hoisted(() => ({
  world: undefined as unknown,
  tableProblem: undefined as string | undefined,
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
    createChain: () => support.fakeChain((hoisted.world as { state: never }).state),
  };
});

const { attestorCapabilities, resetAttestorDepsForTests } = await import("../src/server/attestor");

const TABLE = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";
const env = (over: Record<string, string | undefined> = {}) => ({
  ALLOWED_PLAYERS: "*",
  CC_ALLOWANCE_CHECK: "off",
  ATTESTOR_KEY_FILE: "/not/read.json",
  PNFT_LOOKUP_TABLE: TABLE,
  CC_BUYBACK_PROGRAM_HASH: hashOf(ELF),
  LEGACY_NFT_ENABLED: "on",
  ...over,
});
const KEYS = [...Object.keys(env()), "PNFT_REVIEWED_RULE_SET_REVISION", "ALERT_WEBHOOK_URL"];
let saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  const w = await world();
  deployCcBuyback(w.state);
  hoisted.world = w;
  hoisted.tableProblem = undefined;
  resetAttestorDepsForTests();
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

const use = (over: Record<string, string | undefined> = {}) => {
  for (const [k, v] of Object.entries(env(over))) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};

describe("capabilities legacy", () => {
  it("is false by default: with LEGACY_NFT_ENABLED unset the table is named but no legacy Draw is offered", async () => {
    use({ LEGACY_NFT_ENABLED: undefined });
    expect(await attestorCapabilities()).toEqual({
      email: false,
      borrowing: true,
      pnft: false,
      legacy: false,
      pnftTable: TABLE,
    });
  });

  it("is false when LEGACY_NFT_ENABLED is off", async () => {
    use({ LEGACY_NFT_ENABLED: "off" });
    expect((await attestorCapabilities()).legacy).toBe(false);
  });

  it("is true when borrowing is on, the gate is on, cc_buyback is the tested one and the table is sound", async () => {
    use();
    expect(await attestorCapabilities()).toEqual({
      email: false,
      borrowing: true,
      pnft: false,
      legacy: true,
      pnftTable: TABLE,
    });
  });

  it("is false while the deployed cc_buyback differs from the tested one, and the table is still named for exits", async () => {
    use({ CC_BUYBACK_PROGRAM_HASH: hashOf(new Uint8Array([9, 9, 9])) });
    expect(await attestorCapabilities()).toMatchObject({ legacy: false, pnftTable: TABLE });
  });

  it("is false, with no table named, when the table is not ours", async () => {
    use();
    hoisted.tableProblem = "our lookup table has an authority";
    const out = await attestorCapabilities();
    expect(out.legacy).toBe(false);
    expect(out).not.toHaveProperty("pnftTable");
  });

  it("is false when borrowing is off: no key file, or settings that do not parse", async () => {
    use();
    delete process.env.ATTESTOR_KEY_FILE;
    expect(await attestorCapabilities()).toMatchObject({ borrowing: false, legacy: false });
    use({ ALLOWED_PLAYERS: "everyone" });
    resetAttestorDepsForTests();
    expect(await attestorCapabilities()).toMatchObject({ borrowing: false, legacy: false });
  });

  it("is false when the gate is on but PNFT_LOOKUP_TABLE is not set: a legacy Settle does not fit without our table", async () => {
    use({ PNFT_LOOKUP_TABLE: undefined });
    const out = await attestorCapabilities();
    expect(out.legacy).toBe(false);
    expect(out).not.toHaveProperty("pnftTable");
  });
});
