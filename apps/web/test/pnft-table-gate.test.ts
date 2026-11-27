// A bad PNFT_LOOKUP_TABLE on the web server is found where the preflight runs, before the Deposit, and the operator's log
// names the real problem; the Player reads the plain "not open yet" sentence, and a Core Card is not affected.
import { address } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORE_PROGRAM } from "../../service/src/core";
import { NOW, world } from "../../service/test/support";
import { deployCcBuyback, ELF, hashOf } from "./helpers/cc-buyback";

const hoisted = vi.hoisted(() => ({
  state: undefined as unknown,
  problem: undefined as string | undefined,
  rpcFails: 0,
}));

vi.mock("@card-margin/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@card-margin/service")>();
  const support = await import("../../service/test/support");
  return {
    ...original,
    loadSigner: async () => ({ signer: (hoisted.state as { attestor: unknown }).attestor, looseMode: false }),
    loadLookupTable: async () => ({}),
    loadOurPnftTable: async () => {
      if (hoisted.rpcFails > 0) {
        hoisted.rpcFails--;
        throw new Error("rpc down");
      }
      if (hoisted.problem) throw new original.TableError(hoisted.problem);
      return {};
    },
    createChain: () => support.fakeChain((hoisted.state as { state: never }).state),
    createCollectorCrypt: () => support.fakeCc({ kind: "window", windowEnd: 0n, price: 0n }),
  };
});

const { POST: PREFLIGHT } = await import("../src/app/api/attest/preflight/route");
const { attestDraw, resetAttestorDepsForTests } = await import("../src/server/attestor");

const ENV = {
  ALLOWED_PLAYERS: "*",
  CC_ALLOWANCE_CHECK: "off",
  PNFT_REVIEWED_RULE_SET_REVISION: "2",
  PNFT_LOOKUP_TABLE: "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8",
  CC_BUYBACK_PROGRAM_HASH: hashOf(ELF),
  ALERT_WEBHOOK_URL: "https://hooks.example.com/table",
};
const PNFT_CARD = address("D99iUG9n5xhP35KE6mNDyfPzKXzyidT3D3q64iu4WfZx");
const CORE_CARD = address("6E5JbLHMfUKB863SaMbvUDfukQR97ZNwYYhifsNYixp4");
const PROBLEM = "our lookup table has an authority, so anyone could change it";
let saved: Record<string, string | undefined> = {};
let player = "";

beforeEach(async () => {
  saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ENV);
  const w = await world();
  hoisted.state = w;
  deployCcBuyback(w.state);
  hoisted.problem = PROBLEM;
  hoisted.rpcFails = 0;
  player = w.player.address;
  w.state.accounts.set(PNFT_CARD, {
    address: PNFT_CARD,
    owner: TOKEN_PROGRAM_ADDRESS,
    data: new Uint8Array(82),
  });
  w.state.accounts.set(CORE_CARD, { address: CORE_CARD, owner: CORE_PROGRAM, data: new Uint8Array(120) });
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

const ask = async (card: string) =>
  PREFLIGHT(
    new Request("http://localhost/api/attest/preflight", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.9.0.${Math.floor(Math.random() * 250)}`,
      },
      body: JSON.stringify({ player, principal: "20000000", card }),
    }),
  );

describe("a bad pNFT lookup table", () => {
  it("is refused at the preflight for a pNFT, before the Deposit, with the real problem in the operator's log and a plain sentence for the Player", async () => {
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      const response = await ask(PNFT_CARD);
      const body = (await response.json()) as { ok: boolean; reason?: string; message?: string };
      expect(body).toMatchObject({ ok: false, reason: "pnft-not-enabled" });
      expect(JSON.stringify(body)).not.toMatch(/authority|lookup table|key file/i);
      expect(spy.mock.calls.map((c) => String(c[0])).join("\n")).toContain(PROBLEM);
    } finally {
      spy.mockRestore();
    }
  });

  it("is not a verdict when the chain could not be read: the Player is told to try again, and the next ask reads again", async () => {
    hoisted.problem = undefined;
    hoisted.rpcFails = 1;
    const first = await ask(PNFT_CARD);
    expect(first.status).toBe(503);
    expect(await first.json()).toMatchObject({ ok: false, kind: "unavailable", reason: "chain-unreachable" });
    const second = (await (await ask(PNFT_CARD)).json()) as { reason?: string };
    expect(second.reason).not.toBe("pnft-not-enabled");
    expect(second.reason).not.toBe("chain-unreachable");
  });

  it("does not touch a Core Card", async () => {
    const body = (await (await ask(CORE_CARD)).json()) as { ok: boolean; reason?: string };
    expect(body.reason).not.toBe("pnft-not-enabled");
  });

  it("lets the preflight go on to the service's own checks when the table is sound", async () => {
    hoisted.problem = undefined;
    const body = (await (await ask(PNFT_CARD)).json()) as { reason?: string };
    expect(body.reason).not.toBe("pnft-not-enabled");
  });

  it("is not reported as the key file when the Draw is built: it is not configured, and the log says why", async () => {
    process.env.ATTESTOR_KEY_FILE = "/not/read.json";
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await attestDraw({
        card: PNFT_CARD,
        player,
        principal: "20000000",
        termsVersion: 3,
        maxFee: "200000",
        minDeadline: "1",
        quote: {} as never,
      });
      expect(result).toMatchObject({ ok: false, reason: "attestor-not-configured" });
      expect(JSON.stringify(result)).not.toMatch(/key file/i);
      expect(spy.mock.calls.map((c) => String(c[0])).join("\n")).toContain(PROBLEM);
    } finally {
      delete process.env.ATTESTOR_KEY_FILE;
      spy.mockRestore();
    }
  });
});
