import { beforeEach, describe, expect, it, vi } from "vitest";

const deposit = vi.fn();
vi.mock("../src/lib/txs", () => ({ deposit: (...a: unknown[]) => deposit(...a), custodyOf: vi.fn() }));
vi.mock("../src/lib/draw", () => ({
  requestCustodyQuote: vi.fn(async () => {
    throw new Error("the quote must not be asked in these tests");
  }),
  requestAttestedDraw: vi.fn(),
  signAndSendDraw: vi.fn(),
}));

import { SPEC_LIMITS } from "../src/lib/borrow";
import { preflight, runBorrow } from "../src/lib/borrowRun";
import { fetchCapabilities, parseCapabilities } from "../src/lib/capabilities";

const NOW = 1_800_000_000n;
const reveal = {
  card: {
    address: "So11111111111111111111111111111111111111112",
    name: "Card",
    imageUrl: "",
    insuredValue: 50,
    rarity: "Common",
  },
  buyback: 51_000_000n,
  buybackEndsAt: new Date(Number(NOW + 3n * 86_400n) * 1000),
  packType: "x",
} as never;
const limits = { limits: SPEC_LIMITS, source: "spec" } as never;
const deps = async () => ({ config: {} as never, lookupTables: {} });
const choice = (over: object = {}) =>
  ({
    principal: 30_000_000n,
    market: "SOL",
    side: "long",
    leverage: 3,
    minDeadline: NOW + 2n * 86_400n,
    ...over,
  }) as never;

beforeEach(() => deposit.mockReset());

describe("what can be known is settled before the Deposit is signed", () => {
  it("passes a normal borrow", async () => {
    expect(await preflight({ limits, reveal, choice: choice(), now: NOW, loadDeps: deps })).toMatchObject({
      ok: true,
    });
  });

  it("refuses an amount outside what the Card allows", async () => {
    for (const principal of [1_000_000n, 40_000_000n]) {
      expect(
        await preflight({ limits, reveal, choice: choice({ principal }), now: NOW, loadDeps: deps }),
      ).toMatchObject({ ok: false });
    }
  });

  it("refuses an email that is not shaped like one", async () => {
    const result = await preflight({
      limits,
      reveal,
      choice: choice({ email: "not an email" }),
      now: NOW,
      loadDeps: deps,
    });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/email/) });
  });

  it("refuses when the Deadline shown is no longer available", async () => {
    const result = await preflight({
      limits,
      reveal,
      choice: choice({ minDeadline: NOW + 30n * 86_400n }),
      now: NOW,
      loadDeps: deps,
    });
    expect(result).toMatchObject({ ok: false });
  });

  it("refuses when the Config or the lookup table cannot be read", async () => {
    const result = await preflight({
      limits,
      reveal,
      choice: choice(),
      now: NOW,
      loadDeps: async () => {
        throw new Error("rpc down");
      },
    });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/read the loan's terms/) });
  });

  it("never signs the Deposit when a check fails", async () => {
    const wallet = { name: "W", address: "11111111111111111111111111111111" } as never;
    const outcome = await runBorrow({
      wallet,
      limits,
      reveal,
      resume: false,
      choice: choice({ email: "bad" }),
      onProgress: () => undefined,
      loadDeps: deps,
    });
    expect(outcome).toMatchObject({ ok: false, deposited: false });
    expect(deposit).not.toHaveBeenCalled();
  });
});

describe("the email field follows the server's capabilities", () => {
  it("is on only for a clear yes", () => {
    expect(parseCapabilities({ email: true })).toEqual({ email: true });
    for (const body of [{ email: false }, { email: "true" }, {}, null, "x", 1]) {
      expect(parseCapabilities(body)).toEqual({ email: false });
    }
  });

  it("is off when the route fails, is missing or cannot be reached", async () => {
    const json = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as never;
    expect(await fetchCapabilities(json(200, { email: true }))).toEqual({ email: true });
    expect(await fetchCapabilities(json(404, { email: true }))).toEqual({ email: false });
    expect(
      await fetchCapabilities((async () => {
        throw new Error("offline");
      }) as never),
    ).toEqual({ email: false });
  });
});
