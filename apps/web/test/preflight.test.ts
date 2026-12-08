import { afterEach, describe, expect, it, vi } from "vitest";
import type { BorrowPorts } from "../src/lib/borrowSession/ports";
import { BORROWING_UNAVAILABLE } from "../src/lib/borrowSession/run";
import { openBorrowSession } from "../src/lib/borrowSession/session";
import { fetchCapabilities, parseCapabilities } from "../src/lib/capabilities";
import { askPreflight } from "../src/lib/draw";
import { predict } from "../src/lib/followUps/predict";
import type { TicketChoice } from "../src/lib/ticketChoice";
import { ANA, CARD, fakePorts, fakeWallet, LIMITS, REVEAL, TRADE, until } from "./helpers/borrow-ports";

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
const PLAYER = ANA;
const allowed = async () => ({ refused: false }) as const;
const deps = async () => ({ config: {} as never, lookupTables: {}, collection: PLAYER as never });
const choice = (over: object = {}) =>
  ({
    kind: "perps",
    principal: 30_000_000n,
    market: "SOL",
    side: "long",
    leverage: 3,
    minDeadline: NOW + 2n * 86_400n,
    ...over,
  }) as never;

afterEach(() => vi.useRealTimers());

/**
 * A Borrow pressed on fake ports, with the one thing a test changes. It ends where the run first stops, or at the Draw
 * check (after the Deposit) when every check passed; `shown` is what that check was given.
 */
const check = async (
  over: {
    ask?: BorrowPorts["attestor"]["preflight"];
    deps?: BorrowPorts["drawCheck"]["load"];
    windowEnd?: BorrowPorts["card"]["windowEnd"];
    reveal?: never;
    choice?: never;
  } = {},
) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Number(NOW) * 1000);
  const f = fakePorts();
  f.ports.attestor.preflight = over.ask ?? allowed;
  f.ports.drawCheck.load = over.deps ?? deps;
  if (over.windowEnd) f.ports.card.windowEnd = over.windowEnd;
  const shown: { windowEnd?: bigint }[] = [];
  f.ports.drawCheck.check = async (_transaction, draw) => {
    shown.push(draw as never);
    return { ok: true };
  };
  const session = await pressBorrow(f, over.choice ?? choice(), over.reveal ?? reveal);
  const state = await until(session, (s) => s.at === "stopped" || shown.length > 0);
  session.close();
  const stopped = state.at === "stopped" ? state : undefined;
  return { f, shown, deposited: f.log.includes("deposit"), stopped };
};

/** A session on `f` that has pressed Borrow for `chosen`. */
async function pressBorrow(
  f: ReturnType<typeof fakePorts>,
  chosen: TicketChoice = TRADE,
  shown: typeof REVEAL = REVEAL,
) {
  const session = openBorrowSession(CARD, f.ports, fakeWallet().wallet);
  await until(session, (s) => s.at === "idle");
  session.act({ borrow: chosen, limits: LIMITS, reveal: shown });
  return session;
}

describe("what can be known is settled before the Deposit is signed", () => {
  it("passes a normal borrow", async () => {
    const { deposited, stopped } = await check();
    expect(stopped).toBeUndefined();
    expect(deposited).toBe(true);
  });

  it("refuses an amount outside what the Card allows", async () => {
    for (const principal of [1_000_000n, 50_000_000n]) {
      const { deposited, stopped } = await check({ choice: choice({ principal }) });
      expect(stopped).toMatchObject({ borrowed: false });
      expect(deposited).toBe(false);
    }
  });

  it("refuses an email that is not shaped like one", async () => {
    const { deposited, stopped } = await check({ choice: choice({ email: "not an email" }) });
    expect(stopped).toMatchObject({ message: expect.stringMatching(/email/) });
    expect(deposited).toBe(false);
  });

  it("refuses when the Deadline shown is no longer available", async () => {
    const { deposited, stopped } = await check({ choice: choice({ minDeadline: NOW + 30n * 86_400n }) });
    expect(stopped).toMatchObject({ borrowed: false });
    expect(deposited).toBe(false);
  });

  it("refuses when the Config or the lookup table cannot be read", async () => {
    const { deposited, stopped } = await check({
      deps: async () => {
        throw new Error("rpc down");
      },
    });
    expect(stopped).toMatchObject({ message: expect.stringMatching(/read the loan's terms/) });
    expect(deposited).toBe(false);
  });

  it("never signs the Deposit when a check fails", async () => {
    const f = fakePorts();
    const session = await pressBorrow(f, { ...TRADE, email: "bad" });
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({ borrowed: false });
    expect(f.log).not.toContain("deposit");
  });
});

describe("the email field follows the server's capabilities", () => {
  it("is on only for a clear yes", () => {
    expect(parseCapabilities({ email: true })).toEqual({
      email: true,
      borrowing: true,
      legacy: false,
      compressed: false,
    });
    for (const body of [{ email: false }, { email: "true" }, {}, null, "x", 1]) {
      expect(parseCapabilities(body)).toEqual({
        email: false,
        borrowing: true,
        legacy: false,
        compressed: false,
      });
    }
  });

  it("is off when the route fails, is missing or cannot be reached", async () => {
    const json = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as never;
    expect(await fetchCapabilities(json(200, { email: true }))).toEqual({
      email: true,
      borrowing: true,
      legacy: false,
      compressed: false,
    });
    expect(await fetchCapabilities(json(404, { email: true }))).toEqual({
      email: false,
      borrowing: true,
      legacy: false,
      compressed: false,
    });
    expect(
      await fetchCapabilities((async () => {
        throw new Error("offline");
      }) as never),
    ).toEqual({ email: false, borrowing: true, legacy: false, compressed: false });
  });

  it("offers compressed Cards only for a clear yes, and names our compressed table only when it is an address", () => {
    expect(parseCapabilities({ compressed: true }).compressed).toBe(true);
    for (const value of [false, "true", 1, undefined])
      expect(parseCapabilities({ compressed: value }).compressed).toBe(false);
    const table = "3hfF1UTKKZEP7dmcuFUQvgDxrsVgemgsmTuYmXqeBveh";
    expect(parseCapabilities({ compressedTable: table }).compressedTable).toBe(table);
    expect(parseCapabilities({ compressedTable: "not an address" })).not.toHaveProperty("compressedTable");
  });

  it("reads borrowing as off only when the server says so", () => {
    expect(parseCapabilities({ email: false, borrowing: false })).toEqual({
      email: false,
      borrowing: false,
      legacy: false,
      compressed: false,
    });
    for (const body of [{ borrowing: true }, {}, { borrowing: "false" }, null]) {
      expect(parseCapabilities(body).borrowing).toBe(true);
    }
  });
});

describe("the server's own refusals are asked for before the Deposit", () => {
  const refuses = (reason: string) => async () => ({ refused: true, reason, message: "RAW" }) as never;

  it("stops on a refusal with the Player's sentence and never signs the Deposit", async () => {
    const f = fakePorts();
    f.ports.attestor.preflight = refuses("player-not-allowed");
    const session = await pressBorrow(f);
    const stopped = await until(session, (s) => s.at === "stopped");
    expect(stopped).toMatchObject({ borrowed: false, why: "cannot-borrow" });
    expect(stopped.at === "stopped" && stopped.message).toMatch(/small test group/);
    expect(f.log).not.toContain("deposit");
  });

  it("maps the cap and the allowance through the same sentence table", async () => {
    const cap = await check({ ask: refuses("above-total-cap") });
    expect(cap.stopped).toMatchObject({
      why: "refused",
      message: expect.stringMatching(/close to its limit/),
    });
    const allowance = await check({ ask: refuses("buyback-allowance-too-low") });
    expect(allowance.stopped).toMatchObject({
      why: "cannot-borrow",
      message: expect.stringMatching(/cannot buy this Card back/),
    });
  });

  it("asks with the player, the amount and the Card's price", async () => {
    const seen: unknown[] = [];
    await check({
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

    it("stops for every other status, a network error and a body that cannot be read", async () => {
      for (const status of [400, 401, 403, 500, 502, 503, 504]) {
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
      ).toEqual({ ...NOT_CLEAR, cause: "chain-unreachable" });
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
      expect(await pending).toEqual({ ...NOT_CLEAR, reason: "preflight-timeout" });
      vi.useRealTimers();
    });

    it("keeps how long the server said to wait when it refuses for too many requests", async () => {
      const limited = (headers?: Record<string, string>) =>
        answer(async () =>
          Response.json(
            { ok: false, kind: "unavailable", reason: "rate-limited", message: "m" },
            { status: 429, headers },
          ),
        );
      expect(await limited({ "retry-after": "540" })).toEqual({
        ...NOT_CLEAR,
        reason: "rate-limited",
        retryAfterSecs: 540,
      });
      expect(await limited()).toEqual({ ...NOT_CLEAR, reason: "rate-limited" });
      expect(await limited({ "retry-after": "soon" })).toEqual({ ...NOT_CLEAR, reason: "rate-limited" });
    });

    it("never signs the Deposit after any of those, and tells the Player which it was", async () => {
      const limited = (secs: string) => async () =>
        new Response("{}", { status: 429, headers: { "retry-after": secs } });
      const cases: [string, () => Promise<Response>, string][] = [
        [
          "limited for minutes",
          limited("540"),
          "Too many requests. Please wait 9 minutes and try again. Keep and Sell still work.",
        ],
        [
          "limited for seconds",
          limited("40"),
          "Too many requests. Please wait 40 seconds and try again. Keep and Sell still work.",
        ],
        [
          "limited, no wait given",
          async () => new Response("{}", { status: 429 }),
          "Too many requests. Please wait a few minutes and try again. Keep and Sell still work.",
        ],
        ["500", async () => new Response("{}", { status: 500 }), BORROWING_UNAVAILABLE],
        [
          "503 with a reason we have words for",
          async () =>
            Response.json(
              { ok: false, kind: "unavailable", reason: "chain-unreachable", message: "m" },
              { status: 503 },
            ),
          "We could not reach the Solana network. Try again in a moment. Keep and Sell still work.",
        ],
        [
          "503",
          async () =>
            Response.json({ ok: false, kind: "unavailable", reason: "x", message: "m" }, { status: 503 }),
          BORROWING_UNAVAILABLE,
        ],
        [
          "network",
          async () => {
            throw new Error("offline");
          },
          BORROWING_UNAVAILABLE,
        ],
        ["unreadable", async () => new Response("<html>", { status: 200 }), BORROWING_UNAVAILABLE],
      ];
      for (const [name, make, message] of cases) {
        const f = fakePorts();
        f.ports.attestor.preflight = (input) => askPreflight(input, make as never);
        const session = await pressBorrow(f);
        expect(await until(session, (s) => s.at === "stopped"), name).toMatchObject({
          borrowed: false,
          message,
        });
        expect(f.log, name).not.toContain("deposit");
      }
      expect(BORROWING_UNAVAILABLE).toBe(
        "Borrowing is not available right now. Try again in a moment. Keep and Sell still work.",
      );
    });

    it("says the check was slow when the server does not answer in time, and signs nothing", async () => {
      const f = fakePorts();
      f.ports.attestor.preflight = async () => ({
        refused: true,
        unavailable: true,
        reason: "preflight-timeout",
        message: "",
      });
      const session = await pressBorrow(f);
      expect(await until(session, (s) => s.at === "stopped")).toMatchObject({
        borrowed: false,
        message:
          "The check before borrowing took too long to answer. Try again in a moment. Keep and Sell still work.",
      });
      expect(f.log).not.toContain("deposit");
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

  it("fetches it when the Reveal in hand has none, and returns it for the check", async () => {
    const end = new Date(Number(NOW + 3n * 86_400n) * 1000);
    const result = await check({ reveal: noEnd, windowEnd: async () => end });
    expect(result.stopped).toBeUndefined();
    expect(result.shown).toEqual([expect.objectContaining({ windowEnd: NOW + 3n * 86_400n })]);
  });

  it("refuses with a sentence when it cannot be fetched either", async () => {
    const result = await check({ reveal: noEnd, windowEnd: async () => undefined });
    expect(result.stopped).toMatchObject({
      message: expect.stringMatching(/when this Card's buyback ends/),
    });
    expect(result.deposited).toBe(false);
  });

  it("never signs the Deposit then", async () => {
    const f = fakePorts();
    const session = await pressBorrow(f, TRADE, { ...REVEAL, buybackEndsAt: undefined } as never);
    expect(await until(session, (s) => s.at === "stopped")).toMatchObject({ borrowed: false });
    expect(f.log).not.toContain("deposit");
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
    const result = await check({ ask: async () => answer });
    expect(result.stopped).toMatchObject({
      why: "cannot-borrow",
      message: "Borrowing is not available right now. Keep and Sell still work.",
    });
  });
});

describe("the Deposit follows what the Card is", () => {
  const RULE_SET = "eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9";
  /** Ports whose Deposit also records what it was asked to hold. */
  const recording = (card: object) => {
    const f = fakePorts();
    const deposits: { wallet: string; card: string; standard: unknown }[] = [];
    const real = f.ports.chain.deposit;
    f.ports.chain.deposit = async (wallet, address, standard) => {
      deposits.push({ wallet: wallet.address, card: address, standard });
      return real(wallet, address, standard);
    };
    f.ports.card.read = async () =>
      ({ address: "x", name: "Card", imageUrl: undefined, owner: undefined, ...card }) as never;
    return { f, deposits };
  };

  it("a pNFT is deposited as a pNFT, with the rule set its Metadata names", async () => {
    const { f, deposits } = recording({ standard: "pnft", borrowable: true, ruleSet: RULE_SET });
    const session = await pressBorrow(f);
    await until(session, () => deposits.length === 1);
    expect(deposits).toEqual([
      { wallet: ANA, card: CARD, standard: { standard: "pnft", ruleSet: RULE_SET } },
    ]);
    expect(f.log).toContain("deposit");
    session.close();
  });

  it("a Predictions borrow on a pNFT takes the same path: deposited as a pNFT, with the rule set its Metadata names", async () => {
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
    const { f, deposits } = recording({ standard: "pnft", borrowable: true, ruleSet: RULE_SET });
    f.adapters.predict = predict({
      now: () => NOW,
      getMarket: async () => ({ open: true, closeTime: NOW + 3600n, ...rainPrice, result: null }),
    });
    const session = await pressBorrow(f, {
      kind: "predict",
      principal: 20_000_000n,
      minDeadline: 0n,
      pick: { choice: { ...rain, options: [rainYes] }, option: rainYes, side: "yes", amount: 20_000_000n },
      title: "Will it rain?",
    } as never);
    await until(session, (s) => s.at === "asking");
    session.act("yes");
    await until(session, () => deposits.length === 1);
    expect(deposits).toEqual([
      { wallet: ANA, card: CARD, standard: { standard: "pnft", ruleSet: RULE_SET } },
    ]);
    session.close();
  });

  it("a Card the program cannot hold, or a pNFT under another rule set, is stopped before anything is signed", async () => {
    for (const card of [
      { standard: "unsupported", borrowable: false },
      { standard: "pnft", borrowable: false, ruleSet: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq" },
    ]) {
      const { f, deposits } = recording(card);
      const session = await pressBorrow(f);
      const stopped = await until(session, (s) => s.at === "stopped");
      expect(stopped).toMatchObject({
        borrowed: false,
        why: "cannot-borrow",
        message: expect.stringMatching(/cannot be borrowed against/),
      });
      expect(deposits).toEqual([]);
      expect(f.log).not.toContain("deposit");
    }
  });
});
