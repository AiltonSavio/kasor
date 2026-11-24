// The web app is the real signing path: its route must apply the same gates the Attestor's own server applies.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeCc,
  fakeChain,
  NOW,
  POLICY,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  world,
} from "../../service/test/support";

const TREASURY = address(REAL_QUOTE.treasury);
const hoisted = vi.hoisted(() => ({
  state: undefined as unknown,
  attestor: undefined as unknown,
  window: 0n,
  price: 0n,
}));

vi.mock("@card-margin/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@card-margin/service")>();
  const support = await import("../../service/test/support");
  return {
    ...original,
    loadSigner: async () => ({ signer: hoisted.attestor, looseMode: false }),
    loadLookupTable: async () => ({}),
    createChain: () => support.fakeChain(hoisted.state as never),
    createCollectorCrypt: () =>
      support.fakeCc({ kind: "window", windowEnd: hoisted.window, price: hoisted.price }),
  };
});

const { POST } = await import("../src/app/api/attest/route");
const { GET } = await import("../src/app/api/attest/capabilities/route");
const { resetAttestorDepsForTests } = await import("../src/server/attestor");

const envKeys = [
  "ATTESTOR_KEY_FILE",
  "ALLOWED_PLAYERS",
  "CC_ALLOWANCE_CHECK",
  "CC_TREASURY_ACCOUNT",
  "EMAIL_STORE_DIR",
] as const;
const saved: Record<string, string | undefined> = {};
const dirs: string[] = [];

beforeEach(() => {
  for (const key of envKeys) saved[key] = process.env[key];
  for (const key of envKeys) delete process.env[key];
  resetAttestorDepsForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
});
afterEach(() => {
  vi.useRealTimers();
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function setup(delegatedAmount?: bigint) {
  const w = await world();
  hoisted.state = w.state;
  hoisted.attestor = w.attestor;
  hoisted.window = REAL_WINDOW_END;
  hoisted.price = REAL_PRICE;
  if (delegatedAmount !== undefined) {
    // a real devnet treasury token account with its allowance set
    const { readFileSync } = await import("node:fs");
    const real = JSON.parse(
      readFileSync(new URL("../../service/test/fixtures/treasury-accounts.json", import.meta.url), "utf8"),
    );
    const data = new Uint8Array(Buffer.from(real.devnet.data, "base64"));
    new DataView(data.buffer).setBigUint64(121, delegatedAmount, true);
    (w.state as { accounts: Map<string, unknown> }).accounts.set(TREASURY, {
      address: TREASURY,
      owner: TOKEN_PROGRAM_ADDRESS,
      data,
    });
  }
  process.env.ATTESTOR_KEY_FILE = "/not/read/because/the/signer/is/stubbed.json";
  const body = {
    card: "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h",
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote: REAL_QUOTE,
  };
  const post = async () =>
    (await POST(
      new Request("http://localhost/api/attest", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}`,
        },
        body: JSON.stringify(body),
      }),
    ).then((r) => r.json())) as { ok: boolean; reason?: string; kind?: string };
  return { w, post };
}

describe("the route applies the release gate", () => {
  it("refuses a wallet that is off ALLOWED_PLAYERS, and signs nothing", async () => {
    const t = await setup();
    process.env.ALLOWED_PLAYERS = "11111111111111111111111111111112";
    process.env.CC_ALLOWANCE_CHECK = "off";
    const result = await t.post();
    expect(result).toMatchObject({ ok: false, kind: "refused", reason: "player-not-allowed" });
  });

  it("signs for a wallet that is on the list, and for everyone on a star", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    process.env.ALLOWED_PLAYERS = t.w.player.address;
    expect((await t.post()).ok).toBe(true);
    resetAttestorDepsForTests();
    process.env.ALLOWED_PLAYERS = "*";
    expect((await t.post()).ok).toBe(true);
  });

  it("fails closed when ALLOWED_PLAYERS is absent or misspelled: no Draw is started", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    expect(await t.post()).toMatchObject({
      ok: false,
      kind: "unavailable",
      reason: "attestor-not-configured",
    });
    resetAttestorDepsForTests();
    process.env.ALLOWED_PLAYERS = "everyone";
    expect(await t.post()).toMatchObject({ ok: false, reason: "attestor-not-configured" });
  });
});

describe("the route applies the buyback allowance check", () => {
  it("refuses a Draw whose Quote is above the allowance left", async () => {
    const t = await setup(REAL_PRICE - 1n);
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_TREASURY_ACCOUNT = TREASURY;
    expect(await t.post()).toMatchObject({ ok: false, kind: "refused", reason: "buyback-allowance-too-low" });
  });

  it("signs when the allowance covers the Quote, and refuses when the treasury env is missing", async () => {
    const t = await setup(REAL_PRICE);
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_TREASURY_ACCOUNT = TREASURY;
    // the real devnet account's delegate is the policy account the world's Config names
    void POLICY;
    expect((await t.post()).ok).toBe(true);
    resetAttestorDepsForTests();
    delete process.env.CC_TREASURY_ACCOUNT;
    expect(await t.post()).toMatchObject({ ok: false, reason: "attestor-not-configured" });
  });
});

describe("GET /api/attest/capabilities", () => {
  it("says email is possible only when a store is configured and the gates are valid", async () => {
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_ALLOWANCE_CHECK = "off";
    expect(await (await GET()).json()).toEqual({ email: false });
    const dir = mkdtempSync(join(tmpdir(), "cm-web-email-"));
    dirs.push(dir);
    process.env.EMAIL_STORE_DIR = dir;
    expect(await (await GET()).json()).toEqual({ email: true });
    // a bad gate configuration means no Draw is signed at all, so no email field either
    delete process.env.ALLOWED_PLAYERS;
    expect(await (await GET()).json()).toEqual({ email: false });
  });
});

void fakeCc;
void fakeChain;
