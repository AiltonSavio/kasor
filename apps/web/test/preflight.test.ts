import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deposit = vi.fn();
vi.mock("../src/lib/txs", () => ({ deposit: (...a: unknown[]) => deposit(...a), custodyOf: vi.fn() }));
vi.mock("../src/lib/draw", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/draw")>()),
  requestCustodyQuote: vi.fn(async () => {
    throw new Error("the quote must not be asked in these tests");
  }),
  requestAttestedDraw: vi.fn(),
  signAndSendDraw: vi.fn(),
}));

import { SPEC_LIMITS } from "../src/lib/borrow";
import { preflight, runBorrow } from "../src/lib/borrowRun";
import { fetchCapabilities, parseCapabilities } from "../src/lib/capabilities";
import { askPreflight } from "../src/lib/draw";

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
const PLAYER = "11111111111111111111111111111111";
const allowed = async () => ({ refused: false }) as const;
const deps = async () => ({ config: {} as never, lookupTables: {}, collection: PLAYER as never });
const choice = (over: object = {}) =>
  ({
    principal: 30_000_000n,
    market: "SOL",
    side: "long",
    leverage: 3,
    minDeadline: NOW + 2n * 86_400n,
    ...over,
  }) as never;

beforeEach(() => {
  deposit.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
});

afterEach(() => vi.useRealTimers());

describe("what can be known is settled before the Deposit is signed", () => {
  it("passes a normal borrow", async () => {
    expect(
      await preflight({
        player: PLAYER,
        ask: allowed,
        limits,
        reveal,
        choice: choice(),
        now: NOW,
        loadDeps: deps,
      }),
    ).toMatchObject({
      ok: true,
    });
  });

  it("refuses an amount outside what the Card allows", async () => {
    for (const principal of [1_000_000n, 40_000_000n]) {
      expect(
        await preflight({
          player: PLAYER,
          ask: allowed,
          limits,
          reveal,
          choice: choice({ principal }),
          now: NOW,
          loadDeps: deps,
        }),
      ).toMatchObject({ ok: false });
    }
  });

  it("refuses an email that is not shaped like one", async () => {
    const result = await preflight({
      player: PLAYER,
      ask: allowed,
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
      player: PLAYER,
      ask: allowed,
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
      player: PLAYER,
      ask: allowed,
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
      ask: allowed,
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

describe("the server's own refusals are asked for before the Deposit", () => {
  const refuses = (reason: string) => async () => ({ refused: true, reason, message: "RAW" }) as const;
  const wallet = { name: "W", address: PLAYER } as never;

  it("stops on a refusal with the Player's sentence and never signs the Deposit", async () => {
    const outcome = await runBorrow({
      wallet,
      limits,
      reveal,
      resume: false,
      choice: choice(),
      onProgress: () => undefined,
      loadDeps: deps,
      ask: refuses("player-not-allowed"),
    });
    expect(outcome).toMatchObject({ ok: false, deposited: false, cannotBorrow: true });
    expect(outcome.ok === false && outcome.message).toMatch(/small test group/);
    expect(deposit).not.toHaveBeenCalled();
  });

  it("maps the cap and the allowance through the same sentence table", async () => {
    const cap = await preflight({
      player: PLAYER,
      limits,
      reveal,
      choice: choice(),
      now: NOW,
      loadDeps: deps,
      ask: refuses("above-total-cap"),
    });
    expect(cap).toMatchObject({
      ok: false,
      cannotBorrow: false,
      message: expect.stringMatching(/close to its limit/),
    });
    const allowance = await preflight({
      player: PLAYER,
      limits,
      reveal,
      choice: choice(),
      now: NOW,
      loadDeps: deps,
      ask: refuses("buyback-allowance-too-low"),
    });
    expect(allowance).toMatchObject({
      ok: false,
      cannotBorrow: true,
      message: expect.stringMatching(/cannot buy this Card back/),
    });
  });

  it("asks with the player, the amount and the Card's price", async () => {
    const seen: unknown[] = [];
    await preflight({
      player: PLAYER,
      limits,
      reveal,
      choice: choice(),
      now: NOW,
      loadDeps: deps,
      ask: async (i) => {
        seen.push(i);
        return { refused: false };
      },
    });
    expect(seen).toEqual([{ player: PLAYER, principal: 30_000_000n, price: 51_000_000n }]);
  });

  describe("a missing route or a network error does not block borrowing (the real path still refuses)", () => {
    const answer = (fetchFn: unknown) => askPreflight({ player: PLAYER, principal: 1n }, fetchFn as never);
    it("reads as not refused", async () => {
      expect(
        await answer(async () => {
          throw new Error("offline");
        }),
      ).toEqual({ refused: false });
      expect(await answer(async () => new Response("not found", { status: 404 }))).toEqual({
        refused: false,
      });
      expect(
        await answer(async () =>
          Response.json(
            { ok: false, kind: "unavailable", reason: "chain-unreachable", message: "m" },
            { status: 503 },
          ),
        ),
      ).toEqual({ refused: false });
      expect(await answer(async () => Response.json({ ok: true }))).toEqual({ refused: false });
    });
    it("reads a refusal as one", async () => {
      expect(
        await answer(async () =>
          Response.json({ ok: false, kind: "refused", reason: "paused", message: "m" }, { status: 422 }),
        ),
      ).toEqual({ refused: true, reason: "paused", message: "m" });
    });
  });
});

describe("the check is never run without the end of the window", () => {
  const noEnd = { ...(reveal as object), buybackEndsAt: undefined } as never;
  const base = { player: PLAYER, ask: allowed, limits, choice: choice(), now: NOW, loadDeps: deps };

  it("fetches it when the Reveal in hand has none, and returns it for the check", async () => {
    const end = new Date(Number(NOW + 3n * 86_400n) * 1000);
    const result = await preflight({ ...base, reveal: noEnd, fetchWindowEnd: async () => end });
    expect(result).toMatchObject({ ok: true, windowEnd: NOW + 3n * 86_400n });
  });

  it("refuses with a sentence when it cannot be fetched either", async () => {
    const result = await preflight({ ...base, reveal: noEnd, fetchWindowEnd: async () => undefined });
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/when this Card's buyback ends/),
    });
  });

  it("never signs the Deposit then", async () => {
    const wallet = { name: "W", address: PLAYER } as never;
    const outcome = await runBorrow({
      wallet,
      limits,
      reveal: noEnd,
      resume: false,
      choice: choice(),
      onProgress: () => undefined,
      loadDeps: deps,
      ask: allowed,
      fetchWindowEnd: async () => undefined,
    });
    expect(outcome).toMatchObject({ ok: false, deposited: false });
    expect(deposit).not.toHaveBeenCalled();
  });
});

describe("borrowing switched off on the server is a refusal, not a pass", () => {
  it("stops before the Deposit with a plain sentence", async () => {
    const answer = await askPreflight({ player: PLAYER, principal: 1n }, (async () =>
      Response.json(
        { ok: false, kind: "unavailable", reason: "attestor-not-configured", message: "m" },
        { status: 503 },
      )) as never);
    expect(answer).toEqual({ refused: true, reason: "attestor-not-configured", message: "m" });
    const result = await preflight({
      player: PLAYER,
      limits,
      reveal,
      choice: choice(),
      now: NOW,
      loadDeps: deps,
      ask: async () => answer,
    });
    expect(result).toMatchObject({
      ok: false,
      cannotBorrow: true,
      message: "Borrowing is not available right now. Keep and Sell still work.",
    });
  });

  it("lets a 429, a 503 or a missing route through", async () => {
    for (const make of [
      async () =>
        Response.json(
          { ok: false, kind: "unavailable", reason: "rate-limited", message: "m" },
          { status: 429 },
        ),
      async () =>
        Response.json(
          { ok: false, kind: "unavailable", reason: "chain-unreachable", message: "m" },
          { status: 503 },
        ),
      async () => new Response("no", { status: 404 }),
    ]) {
      expect(await askPreflight({ player: PLAYER, principal: 1n }, make as never)).toEqual({
        refused: false,
      });
    }
  });
});
