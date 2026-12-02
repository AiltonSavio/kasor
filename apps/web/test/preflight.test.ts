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

vi.mock("../src/lib/useYours", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/useYours")>()),
  fetchCardInfo: vi.fn(async () => ({
    standard: "core",
    borrowable: true,
    address: "x",
    name: "Card",
    imageUrl: undefined,
    owner: undefined,
  })),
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
const limits = { limits: SPEC_LIMITS, source: "chain" } as never;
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

  it("refuses a perp trade under $10, which Jupiter Perps cannot open, while a $5 Loan is allowed", async () => {
    const result = await preflight({
      player: PLAYER,
      ask: allowed,
      limits,
      reveal,
      choice: choice({ principal: 7_000_000n }),
      now: NOW,
      loadDeps: deps,
    });
    expect(result).toMatchObject({
      ok: false,
      message: "A trade needs at least $10. Choose a larger amount.",
    });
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
    expect(parseCapabilities({ email: true })).toEqual({ email: true, borrowing: true, legacy: false });
    for (const body of [{ email: false }, { email: "true" }, {}, null, "x", 1]) {
      expect(parseCapabilities(body)).toEqual({ email: false, borrowing: true, legacy: false });
    }
  });

  it("is off when the route fails, is missing or cannot be reached", async () => {
    const json = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as never;
    expect(await fetchCapabilities(json(200, { email: true }))).toEqual({
      email: true,
      borrowing: true,
      legacy: false,
    });
    expect(await fetchCapabilities(json(404, { email: true }))).toEqual({
      email: false,
      borrowing: true,
      legacy: false,
    });
    expect(
      await fetchCapabilities((async () => {
        throw new Error("offline");
      }) as never),
    ).toEqual({ email: false, borrowing: true, legacy: false });
  });

  it("reads borrowing as off only when the server says so", () => {
    expect(parseCapabilities({ email: false, borrowing: false })).toEqual({
      email: false,
      borrowing: false,
      legacy: false,
    });
    for (const body of [{ borrowing: true }, {}, { borrowing: "false" }, null]) {
      expect(parseCapabilities(body).borrowing).toBe(true);
    }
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
    expect(seen).toEqual([
      {
        player: PLAYER,
        principal: 30_000_000n,
        price: 51_000_000n,
        card: "So11111111111111111111111111111111111111112",
      },
    ]);
  });

  it("sends the Card's address in the request body, so the server can refuse a pNFT whose rules it has not reviewed", async () => {
    let body: Record<string, unknown> = {};
    await askPreflight({ player: PLAYER, principal: 1n, card: "Card1111" }, (async (
      _url: unknown,
      init: RequestInit,
    ) => {
      body = JSON.parse(String(init.body));
      return Response.json({ ok: true });
    }) as never);
    expect(body.card).toBe("Card1111");
  });

  describe("the Deposit is signed only when the server has just said the borrow can go ahead", () => {
    const answer = (fetchFn: unknown) => askPreflight({ player: PLAYER, principal: 1n }, fetchFn as never);
    const NOT_CLEAR = { refused: true, unavailable: true, reason: "preflight-unavailable", message: "" };

    it("goes on for { ok: true } and for a 404 on the route itself (an older server)", async () => {
      expect(await answer(async () => Response.json({ ok: true }))).toEqual({ refused: false });
      expect(await answer(async () => new Response("not found", { status: 404 }))).toEqual({
        refused: false,
      });
    });

    it("stops for every other status, a network error, a timeout and a body that cannot be read", async () => {
      for (const status of [400, 401, 403, 429, 500, 502, 503, 504]) {
        expect(await answer(async () => new Response("{}", { status })), `status ${status}`).toEqual(
          NOT_CLEAR,
        );
      }
      expect(
        await answer(async () =>
          Response.json(
            { ok: false, kind: "unavailable", reason: "chain-unreachable", message: "m" },
            { status: 503 },
          ),
        ),
      ).toEqual(NOT_CLEAR);
      expect(
        await answer(async () => {
          throw new Error("offline");
        }),
      ).toEqual(NOT_CLEAR);
      expect(await answer(async () => new Response("<html>oops</html>", { status: 200 }))).toEqual(NOT_CLEAR);
      expect(await answer(async () => Response.json({ fine: true }))).toEqual(NOT_CLEAR);
    });

    it("stops when the server does not answer in time", async () => {
      vi.useFakeTimers();
      const never = (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      const pending = answer(never);
      await vi.advanceTimersByTimeAsync(9_000);
      expect(await pending).toEqual(NOT_CLEAR);
      vi.useRealTimers();
    });

    it("never signs the Deposit after any of those, and says so in the Player's words", async () => {
      const wallet = { name: "W", address: PLAYER } as never;
      const cases: [string, () => Promise<Response>][] = [
        ["429", async () => new Response("{}", { status: 429 })],
        ["500", async () => new Response("{}", { status: 500 })],
        [
          "503",
          async () =>
            Response.json({ ok: false, kind: "unavailable", reason: "x", message: "m" }, { status: 503 }),
        ],
        [
          "network",
          async () => {
            throw new Error("offline");
          },
        ],
        ["unreadable", async () => new Response("<html>", { status: 200 })],
      ];
      for (const [name, make] of cases) {
        deposit.mockReset();
        const outcome = await runBorrow({
          wallet,
          limits,
          reveal,
          resume: false,
          choice: choice(),
          onProgress: () => undefined,
          loadDeps: deps,
          ask: (input) => askPreflight(input, make as never),
        });
        expect(outcome, name).toMatchObject({
          ok: false,
          deposited: false,
          message: "Borrowing is not available right now. Try again in a moment. Keep and Sell still work.",
        });
        expect(deposit, name).not.toHaveBeenCalled();
      }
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
});

describe("the Deposit follows what the Card is", () => {
  const wallet = { name: "W", address: "11111111111111111111111111111111" } as never;
  const run = (card: object) =>
    runBorrow({
      wallet,
      limits,
      reveal,
      resume: false,
      choice: choice(),
      onProgress: () => undefined,
      loadDeps: deps,
      ask: allowed,
      readCard: async () =>
        ({ address: "x", name: "Card", imageUrl: undefined, owner: undefined, ...card }) as never,
    });

  it("a pNFT is deposited as a pNFT, with the rule set its Metadata names", async () => {
    const outcome = await run({
      standard: "pnft",
      borrowable: true,
      ruleSet: "eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9",
    });
    expect(deposit).toHaveBeenCalledWith(wallet, "So11111111111111111111111111111111111111112", {
      standard: "pnft",
      ruleSet: "eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9",
    });
    expect(outcome).toMatchObject({ ok: false, deposited: true });
  });

  it("a Predictions borrow on a pNFT takes the same path: deposited as a pNFT, with the rule set its Metadata names", async () => {
    const RULE_SET = "eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9";
    const rainPrice = { yesPriceUsd: 500_000n, noPriceUsd: 500_000n };
    const rainYes = { marketId: "RAIN", label: "Yes", closeTime: NOW + 3600n, ...rainPrice };
    const rain = {
      eventId: "rain",
      title: "Will it rain?",
      kind: "crypto",
      closeTime: NOW + 3600n,
      fill: "keeper",
      minOrder: 5_000_000n,
      maxOrder: null,
    };
    const outcome = await runBorrow({
      wallet,
      limits,
      reveal,
      resume: false,
      choice: choice({
        market: undefined,
        side: undefined,
        leverage: undefined,
        pick: {
          choice: { ...rain, options: [rainYes] },
          option: rainYes,
          side: "yes",
          amount: 30_000_000n,
        },
        title: "Will it rain?",
      }),
      onProgress: () => undefined,
      loadDeps: deps,
      ask: allowed,
      // the bet's own terms are settled before the Deposit: here the Player agrees to the ones on offer
      confirmBet: async () => true,
      betDeps: {
        now: () => NOW,
        getMarket: async () => ({ open: true, closeTime: NOW + 3600n, ...rainPrice, result: null }),
      },
      readCard: async () =>
        ({ address: "x", name: "Card", standard: "pnft", borrowable: true, ruleSet: RULE_SET }) as never,
    });
    expect(deposit).toHaveBeenCalledWith(wallet, "So11111111111111111111111111111111111111112", {
      standard: "pnft",
      ruleSet: RULE_SET,
    });
    expect(outcome).toMatchObject({ ok: false, deposited: true });
  });

  it("a Card the program cannot hold, or a pNFT under another rule set, is stopped before anything is signed", async () => {
    for (const card of [
      { standard: "unsupported", borrowable: false },
      { standard: "pnft", borrowable: false, ruleSet: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq" },
    ]) {
      deposit.mockReset();
      const outcome = await run(card);
      expect(outcome).toMatchObject({
        ok: false,
        deposited: false,
        cannotBorrow: true,
        message: expect.stringMatching(/cannot be borrowed against/),
      });
      expect(deposit).not.toHaveBeenCalled();
    }
  });
});
