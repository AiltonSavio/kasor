import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address, generateKeyPairSigner } from "@solana/kit";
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
const { POST } = await import("../src/app/api/attest/route");
const { GET } = await import("../src/app/api/attest/capabilities/route");
const { POST: PREFLIGHT } = await import("../src/app/api/attest/preflight/route");
const { resetAttestorDepsForTests: reset } = await import("../src/server/attestor");
let ports: Parameters<typeof reset>[0];
const resetAttestorDepsForTests = () => reset(ports);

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
  ports = undefined;
  for (const key of envKeys) saved[key] = process.env[key];
  for (const key of envKeys) delete process.env[key];
  resetAttestorDepsForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
});
afterEach(() => {
  reset();
  vi.useRealTimers();
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function setup(delegatedAmount?: bigint) {
  const w = await world();
  ports = {
    chain: fakeChain(w.state),
    attestor: w.attestor,
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
  };
  resetAttestorDepsForTests();
  if (delegatedAmount !== undefined) {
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
    void POLICY;
    expect((await t.post()).ok).toBe(true);
    resetAttestorDepsForTests();
    delete process.env.CC_TREASURY_ACCOUNT;
    expect(await t.post()).toMatchObject({ ok: false, reason: "attestor-not-configured" });
  });
});

describe("GET /api/attest/capabilities", () => {
  it("says no email: the email is switched off, and a configured store refuses the gates instead of being used", async () => {
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_ALLOWANCE_CHECK = "off";
    process.env.ATTESTOR_KEY_FILE = "/not/read.json";
    expect(await (await GET()).json()).toEqual({
      email: false,
      borrowing: true,
      pnft: false,
      legacy: false,
      compressed: false,
    });
    const dir = mkdtempSync(join(tmpdir(), "cm-web-email-"));
    dirs.push(dir);
    process.env.EMAIL_STORE_DIR = dir;
    expect(await (await GET()).json()).toEqual({
      email: false,
      borrowing: false,
      pnft: false,
      legacy: false,
      compressed: false,
    });
  });

  it("answers 200 with borrowing false when the gate settings are absent, malformed, or the key file is not set", async () => {
    process.env.CC_ALLOWANCE_CHECK = "off";
    process.env.ATTESTOR_KEY_FILE = "/not/read.json";
    let response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      email: false,
      borrowing: false,
      pnft: false,
      legacy: false,
      compressed: false,
    });
    for (const wrong of ["everyone", "all", "**", "nonsense,,"]) {
      process.env.ALLOWED_PLAYERS = wrong;
      response = await GET();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        email: false,
        borrowing: false,
        pnft: false,
        legacy: false,
        compressed: false,
      });
    }
    process.env.ALLOWED_PLAYERS = "*";
    delete process.env.ATTESTOR_KEY_FILE;
    expect(await (await GET()).json()).toEqual({
      email: false,
      borrowing: false,
      pnft: false,
      legacy: false,
      compressed: false,
    });
  });

  it("says pnft false while the gate for programmable NFTs is off, so a pack of them is not offered as borrowable while Draws are refused (the true cases are in pnft-capabilities.test.ts)", async () => {
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_ALLOWANCE_CHECK = "off";
    process.env.ATTESTOR_KEY_FILE = "/not/read.json";
    expect(await (await GET()).json()).toEqual({
      email: false,
      borrowing: true,
      pnft: false,
      legacy: false,
      compressed: false,
    });
  });
});

describe("a server without its gate settings", () => {
  const errors = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
  const lines = (spy: ReturnType<typeof errors>) =>
    spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("attestor-not-configured"));

  it("answers 503 attestor-not-configured on the attest and the preflight routes, never a 500, for an absent and for a malformed setting", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    const preflight = async () =>
      PREFLIGHT(
        new Request("http://localhost/api/attest/preflight", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `10.2.0.${Math.floor(Math.random() * 250)}`,
          },
          body: JSON.stringify({ player: t.w.player.address, principal: "20000000" }),
        }),
      );
    for (const setting of [undefined, "everyone", "all", "**"]) {
      resetAttestorDepsForTests();
      if (setting === undefined) delete process.env.ALLOWED_PLAYERS;
      else process.env.ALLOWED_PLAYERS = setting;
      const pre = await preflight();
      expect(pre.status).toBe(503);
      expect(await pre.json()).toMatchObject({
        ok: false,
        kind: "unavailable",
        reason: "attestor-not-configured",
      });
      const real = await POST(
        new Request("http://localhost/api/attest", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `10.3.0.${Math.floor(Math.random() * 250)}`,
          },
          body: JSON.stringify({
            card: "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h",
            player: t.w.player.address,
            principal: "20000000",
            termsVersion: 3,
            maxFee: "200000",
            minDeadline: "1",
            quote: REAL_QUOTE,
          }),
        }),
      );
      expect(real.status).toBe(503);
      expect(await real.json()).toMatchObject({
        ok: false,
        kind: "unavailable",
        reason: "attestor-not-configured",
      });
    }
  });

  it("logs the cause once at error level, not once per request, and again when the cause changes", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    const spy = errors();
    const ask = () =>
      PREFLIGHT(
        new Request("http://localhost/api/attest/preflight", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `10.4.0.${Math.floor(Math.random() * 250)}`,
          },
          body: JSON.stringify({ player: t.w.player.address, principal: "20000000" }),
        }),
      );
    try {
      delete process.env.ALLOWED_PLAYERS;
      await ask();
      await ask();
      await GET();
      await ask();
      expect(lines(spy)).toHaveLength(1);
      expect(lines(spy)[0]).toContain("ALLOWED_PLAYERS is required");
      process.env.ALLOWED_PLAYERS = "everyone";
      await ask();
      await ask();
      expect(lines(spy)).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("POST /api/attest/preflight, the dry run before the Deposit", () => {
  const ask = async (body: unknown, ip = `10.1.0.${Math.floor(Math.random() * 250)}`) => {
    const response = await PREFLIGHT(
      new Request("http://localhost/api/attest/preflight", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip },
        body: JSON.stringify(body),
      }),
    );
    return {
      status: response.status,
      json: (await response.json()) as { ok: boolean; reason?: string; kind?: string },
    };
  };

  it("refuses a wallet off the list with the reason the real path gives", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    process.env.ALLOWED_PLAYERS = "11111111111111111111111111111112";
    const real = await t.post();
    const pre = await ask({ player: t.w.player.address, principal: (20n * USDC).toString() });
    expect(pre.status).toBe(422);
    expect(pre.json.reason).toBe("player-not-allowed");
    expect(pre.json.reason).toBe(real.reason);
  });

  it("applies the allowance check against the price the page gives, and not without it", async () => {
    const t = await setup(REAL_PRICE - 1n);
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_TREASURY_ACCOUNT = TREASURY;
    const withPrice = await ask({
      player: t.w.player.address,
      principal: (20n * USDC).toString(),
      price: REAL_PRICE.toString(),
    });
    expect(withPrice.json).toMatchObject({ ok: false, reason: "buyback-allowance-too-low" });
    expect(withPrice.json.reason).toBe((await t.post()).reason);
    expect((await ask({ player: t.w.player.address, principal: (20n * USDC).toString() })).json.ok).toBe(
      true,
    );
  });

  it("fails closed with attestor-not-configured when the gates do not parse, and signs and keeps nothing", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    const pre = await ask({ player: t.w.player.address, principal: (20n * USDC).toString() });
    expect(pre.json).toMatchObject({ ok: false, reason: "attestor-not-configured" });
  });

  it("answers 400 to a request without a player or a principal", async () => {
    await setup();
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_ALLOWANCE_CHECK = "off";
    expect((await ask({ principal: "20000000" })).status).toBe(400);
    expect((await ask({ player: "x" })).status).toBe(400);
  });

  it("is rate limited like the attest route: 20 a minute per address", async () => {
    await setup();
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_ALLOWANCE_CHECK = "off";
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) {
      const stranger = (await generateKeyPairSigner()).address;
      statuses.push((await ask({ player: stranger, principal: (20n * USDC).toString() }, "10.9.9.9")).status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses[21]).toBe(429);
  });

  it("lets one wallet ask 30 times in ten minutes, two for each Borrow at a Loan a minute and room to spare, then says how long to wait", async () => {
    const t = await setup();
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_ALLOWANCE_CHECK = "off";
    const body = { player: t.w.player.address, principal: (20n * USDC).toString() };
    const send = (i: number) =>
      PREFLIGHT(
        new Request("http://localhost/api/attest/preflight", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": `10.7.${i}.1` },
          body: JSON.stringify(body),
        }),
      );
    for (let i = 0; i < 30; i++) expect((await send(i)).status, `request ${i + 1}`).toBe(200);
    const refused = await send(30);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("600");
    expect(await refused.json()).toMatchObject({ reason: "rate-limited" });
  });
});

describe("the web server's own log of what it signed and refused", () => {
  const captured = async (run: () => Promise<unknown>) => {
    const written: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
      written.push(String(chunk));
      return true;
    }) as never);
    try {
      await run();
    } finally {
      spy.mockRestore();
    }
    return written
      .flatMap((text) => text.split("\n"))
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => String(line.event).startsWith("draw-"));
  };
  const attest = (body: unknown) =>
    POST(
      new Request("http://localhost/api/attest", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": `10.5.0.${Math.floor(Math.random() * 250)}`,
        },
        body: JSON.stringify(body),
      }),
    );

  it("writes one `draw-attested` line for a signed Draw: the Card, the Player, the principal, the window, the Deadline and both totals", async () => {
    const t = await setup(REAL_PRICE);
    process.env.ALLOWED_PLAYERS = "*";
    process.env.CC_TREASURY_ACCOUNT = TREASURY;
    const body = {
      card: "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h",
      player: t.w.player.address,
      principal: (20n * USDC).toString(),
      termsVersion: 3,
      maxFee: "200000",
      minDeadline: (NOW + 900n).toString(),
      quote: REAL_QUOTE,
    };
    const lines = await captured(async () => {
      const response = await attest(body);
      expect(response.status).toBe(200);
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: "info",
      event: "draw-attested",
      card: body.card,
      player: t.w.player.address,
      principal: "20000000",
      windowEnd: REAL_WINDOW_END.toString(),
      totals: { outstandingPrincipal: "0", forfeitedUnpaid: "0", maxOutstanding: "1000000000" },
    });
    expect(lines[0]?.deadline).toBeTruthy();
    const text = JSON.stringify(lines[0]);
    expect(text).not.toContain("ed25519Instruction");
    expect(text).not.toContain(REAL_QUOTE.memo);
    expect(text).not.toContain("transaction");
  });

  it("writes one `draw-refused` line, at warn, for a refusal, with the reason and the totals, and never the request", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    process.env.ALLOWED_PLAYERS = "11111111111111111111111111111112";
    const body = {
      card: "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h",
      player: t.w.player.address,
      principal: (20n * USDC).toString(),
      termsVersion: 3,
      maxFee: "200000",
      minDeadline: (NOW + 900n).toString(),
      quote: REAL_QUOTE,
    };
    const lines = await captured(async () => {
      expect((await attest(body)).status).toBe(422);
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: "warn",
      event: "draw-refused",
      reason: "player-not-allowed",
      totals: { outstandingPrincipal: "0", forfeitedUnpaid: "0", maxOutstanding: "1000000000" },
    });
    expect(JSON.stringify(lines[0])).not.toContain("example.com");
  });

  it("writes a refusal for the email too without the address, and one line per call", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    process.env.ALLOWED_PLAYERS = "*";
    const body = {
      card: "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h",
      player: t.w.player.address,
      principal: (20n * USDC).toString(),
      termsVersion: 3,
      maxFee: "200000",
      minDeadline: (NOW + 900n).toString(),
      quote: REAL_QUOTE,
      email: "ana@example.com",
    };
    const lines = await captured(async () => {
      await attest(body);
      await attest(body);
    });
    expect(lines.map((l) => l.reason)).toEqual(["email-unavailable", "email-unavailable"]);
    expect(JSON.stringify(lines)).not.toContain("example.com");
  });

  it("writes a preflight refusal at a lower level than the attest refusal, and nothing for a preflight that passes", async () => {
    const t = await setup();
    process.env.CC_ALLOWANCE_CHECK = "off";
    process.env.ALLOWED_PLAYERS = "11111111111111111111111111111112";
    const ask = (principal: string) =>
      PREFLIGHT(
        new Request("http://localhost/api/attest/preflight", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `10.6.0.${Math.floor(Math.random() * 250)}`,
          },
          body: JSON.stringify({ player: t.w.player.address, principal }),
        }),
      );
    const refused = await captured(async () => {
      await ask("20000000");
    });
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({
      level: "info",
      event: "draw-preflight-refused",
      reason: "player-not-allowed",
    });
    resetAttestorDepsForTests();
    process.env.ALLOWED_PLAYERS = "*";
    const passed = await captured(async () => {
      expect((await ask("20000000")).status).toBe(200);
    });
    expect(passed).toEqual([]);
  });
});

it("reads the Card verdict through the real gate without asking for an amount or signing", async () => {
  const { POST: read } = await import("../src/app/api/attest/card/route");
  const { w } = await setup();
  process.env.ALLOWED_PLAYERS = "*";
  process.env.CC_ALLOWANCE_CHECK = "off";
  const ask = async (player: string) =>
    (
      await read(
        new Request("http://localhost/api/attest/card", {
          method: "POST",
          body: JSON.stringify({ card: "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h", player }),
        }),
      )
    ).json();
  expect(await ask(w.player.address)).toEqual({ ok: true, standard: "core" });
  expect(await ask(w.attestor.address)).toEqual({ ok: false, reason: "not-the-loans-player" });
  expect(await ask("invalid")).toMatchObject({ ok: false });
  expect(w.state.blockhashCalls).toBe(0);
});
