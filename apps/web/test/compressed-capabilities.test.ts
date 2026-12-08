import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, world } from "../../service/test/support";
import { deployCcBuyback, ELF, hashOf } from "./helpers/cc-buyback";

const hoisted = vi.hoisted(() => ({
  world: undefined as unknown,
  tableProblem: undefined as string | undefined,
}));

vi.mock("@kasor/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@kasor/service")>();
  const support = await import("../../service/test/support");
  return {
    ...original,
    loadSigner: async () => ({ signer: (hoisted.world as { attestor: unknown }).attestor, looseMode: false }),
    loadLookupTable: async () => ({}),
    loadOurPnftTable: async () => ({}),
    loadOurCompressedTable: async () => {
      if (hoisted.tableProblem) throw new original.TableError(hoisted.tableProblem);
      return {};
    },
    createChain: () => support.fakeChain((hoisted.world as { state: never }).state),
  };
});

const { attestorCapabilities, resetAttestorDepsForTests } = await import("../src/server/attestor");

const TABLE = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";
const COMPRESSED_TABLE = "9xQeWvG8dTXLtwLMsmCgUdZQCaZtTAHQq5oZVSGeMGKk";
const env = (over: Record<string, string | undefined> = {}) => ({
  ALLOWED_PLAYERS: "*",
  CC_ALLOWANCE_CHECK: "off",
  ATTESTOR_KEY_FILE: "/not/read.json",
  PNFT_LOOKUP_TABLE: TABLE,
  CC_BUYBACK_PROGRAM_HASH: hashOf(ELF),
  COMPRESSED_LOOKUP_TABLE: COMPRESSED_TABLE,
  COMPRESSED_CARDS_ENABLED: "on",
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

describe("capabilities compressed", () => {
  it("is false by default: with COMPRESSED_CARDS_ENABLED unset no compressed Draw is offered, the table still named for exits", async () => {
    use({ COMPRESSED_CARDS_ENABLED: undefined });
    expect(await attestorCapabilities()).toMatchObject({
      borrowing: true,
      compressed: false,
      compressedTable: COMPRESSED_TABLE,
    });
  });

  it("is true when borrowing is on, the switch is on, cc_buyback is the tested one and our compressed table is sound", async () => {
    use();
    expect(await attestorCapabilities()).toMatchObject({
      borrowing: true,
      compressed: true,
      legacy: false,
      compressedTable: COMPRESSED_TABLE,
    });
  });

  it("is false while the deployed cc_buyback differs from the tested one", async () => {
    use({ CC_BUYBACK_PROGRAM_HASH: hashOf(new Uint8Array([9, 9, 9])) });
    expect((await attestorCapabilities()).compressed).toBe(false);
  });

  it("is false when our compressed table is not ours, or not set", async () => {
    use();
    hoisted.tableProblem = "our compressed table has an authority";
    const unusable = await attestorCapabilities();
    expect(unusable.compressed).toBe(false);
    expect(unusable).not.toHaveProperty("compressedTable");
    resetAttestorDepsForTests();
    hoisted.tableProblem = undefined;
    use({ COMPRESSED_LOOKUP_TABLE: undefined });
    expect((await attestorCapabilities()).compressed).toBe(false);
  });
});
