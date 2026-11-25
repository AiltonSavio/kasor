// Every preflight for a pNFT checks that the deployed cc_buyback is the tested one. The program's data is about 438 KB, so two
// preflights must read it once, not twice: the answer is kept, however the web builds its per-request dependencies.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PNFT_METADATA, PNFT_MINT, PNFT_MINT_ACCOUNT } from "../../service/test/pnft-fixtures";
import { NOW, world } from "../../service/test/support";
import { deployCcBuyback, ELF, hashOf, PROGRAM_DATA } from "./helpers/cc-buyback";

const hoisted = vi.hoisted(() => ({ world: undefined as unknown, programReads: 0 }));

vi.mock("@card-margin/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@card-margin/service")>();
  const support = await import("../../service/test/support");
  return {
    ...original,
    loadOurPnftTable: async () => ({}),
    createChain: () => {
      const chain = support.fakeChain((hoisted.world as { state: never }).state);
      return {
        ...chain,
        getAccount: async (a: string) => {
          if (a === PROGRAM_DATA) hoisted.programReads++;
          return chain.getAccount(a as never);
        },
      };
    },
  };
});

const { POST: PREFLIGHT } = await import("../src/app/api/attest/preflight/route");
const { resetAttestorDepsForTests } = await import("../src/server/attestor");

const ENV = {
  ALLOWED_PLAYERS: "*",
  CC_ALLOWANCE_CHECK: "off",
  PNFT_REVIEWED_RULE_SET_REVISION: "2",
  PNFT_LOOKUP_TABLE: "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8",
  CC_BUYBACK_PROGRAM_HASH: hashOf(ELF),
  ALERT_WEBHOOK_URL: "https://hooks.example.com/hash",
};
let saved: Record<string, string | undefined> = {};
let player = "";

beforeEach(async () => {
  saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ENV);
  const w = await world();
  deployCcBuyback(w.state);
  w.state.accounts.set(PNFT_MINT, PNFT_MINT_ACCOUNT);
  w.state.accounts.set(PNFT_METADATA.address, PNFT_METADATA);
  hoisted.world = w;
  hoisted.programReads = 0;
  player = w.player.address;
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
});

const ask = () =>
  PREFLIGHT(
    new Request("http://localhost/api/attest/preflight", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.8.0.${Math.floor(Math.random() * 250)}`,
      },
      body: JSON.stringify({ player, principal: "20000000", card: PNFT_MINT }),
    }),
  );

describe("the cc_buyback check at the preflight", () => {
  it("reads the program's data once for two preflights", async () => {
    await ask();
    await ask();
    expect(hoisted.programReads).toBe(1);
  });
});
