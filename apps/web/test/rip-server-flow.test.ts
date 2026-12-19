import { afterEach, describe, expect, it, vi } from "vitest";
import { describeError } from "../src/lib/errorWords";
import {
  awaitVerdict,
  BUYBACK_WAIT,
  followPurchase,
  NOT_SENT,
  NOTHING_PAID,
  notSent,
  PackStillOpening,
  ripPack,
  UNCONFIRMED,
} from "../src/lib/flow";
import { CARD, stubPackServer, view, withCard } from "./support/packServer";

const BUYBACK = { ...BUYBACK_WAIT };
afterEach(() => {
  Object.assign(BUYBACK_WAIT, BUYBACK);
  vi.unstubAllGlobals();
});

const wallet = {
  name: "test",
  address: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
  signTransaction: async (tx: Uint8Array) => tx,
} as never;
const PACK = { code: "pokemon_25", price: 25 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const urls = (server: ReturnType<typeof stubPackServer>) =>
  server.calls.map((c) => `${c.method} ${c.url.replace(/\?.*/, "")}`);

describe("a rip through the server", () => {
  it.each(["public", "app"] as const)(
    "keeps ordinary referrals separate from %s checkout identity",
    async (kind) => {
      const server = stubPackServer();
      const storage = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      });
      const { captureReferral } = await import("../src/lib/referral");
      captureReferral("?ref=RiverClub");
      const id = "c".repeat(32);
      await ripPack(wallet, PACK, () => undefined, { checkout: { id, kind } });
      expect(server.calls[0]?.body?.ref).toBe(kind === "public" ? "riverclub" : undefined);
      expect(server.calls[0]?.body?.checkout).toBe(id);
    },
  );

  it("reserves, signs, submits and follows the Purchase; it never asks Collector Crypt to open the pack", async () => {
    const server = stubPackServer();
    const reveal = await ripPack(wallet, PACK, () => undefined);
    expect(reveal).toMatchObject({
      card: { address: CARD, name: "Zoro" },
      buyback: 51_000_000n,
      paymentSignature: "sig",
      packType: "pokemon_25",
      purchaseId: "p".repeat(32),
    });
    expect(urls(server).slice(0, 3)).toEqual([
      "POST /api/cc/generatePack",
      "POST /api/cc/submitTransaction",
      `GET /api/purchases/${"p".repeat(32)}`,
    ]);
    expect(server.calls.some((c) => c.url.includes("openPack"))).toBe(false);
    expect(server.calls[0]?.body).toMatchObject({ network: "devnet", price: "25000000" });
    expect(server.calls[1]?.body).toMatchObject({ network: "devnet", signedTransaction: "AAAA" });
  });

  it("pays with a composed transaction: signs what the composer built from the issued payment and names the Purchase", async () => {
    const server = stubPackServer();
    const signedBytes: Uint8Array[] = [];
    const signer = {
      ...(wallet as object),
      signTransaction: async (tx: Uint8Array) => {
        signedBytes.push(tx);
        return tx;
      },
    } as never;
    const issued: Uint8Array[] = [];
    const reveal = await ripPack(signer, PACK, () => undefined, {
      compose: async (bytes) => {
        issued.push(bytes);
        return Uint8Array.from([9, 9, 9]);
      },
    });
    expect(reveal).toMatchObject({ card: { address: CARD }, purchaseId: "p".repeat(32) });
    // "AAAA" is the issued payment the stub server answers with
    expect(issued.map((b) => Buffer.from(b).toString("base64"))).toEqual(["AAAA"]);
    expect(signedBytes).toEqual([Uint8Array.from([9, 9, 9])]);
    expect(server.calls[1]?.body).toEqual({
      network: "devnet",
      signedTransaction: Buffer.from([9, 9, 9]).toString("base64"),
      purchase: "p".repeat(32),
    });
  });

  it("when the composed transaction cannot be built, signs nothing, gives the reservation back and says why", async () => {
    const server = stubPackServer();
    let asked = 0;
    const signer = {
      ...(wallet as object),
      signTransaction: async (tx: Uint8Array) => {
        asked++;
        return tx;
      },
    } as never;
    const why = new Error("Its swap is too large to send with the Pack.");
    await expect(
      ripPack(signer, PACK, () => undefined, {
        compose: async () => {
          throw why;
        },
      }),
    ).rejects.toBe(why);
    expect(asked).toBe(0);
    expect(urls(server)).toEqual(["POST /api/cc/generatePack", "POST /api/purchases/cancel"]);
  });

  it("names no Purchase on the submit of the vault's own payment", async () => {
    const server = stubPackServer();
    await ripPack(wallet, PACK, () => undefined);
    expect(server.calls[1]?.body).toEqual({ network: "devnet", signedTransaction: "AAAA" });
  });

  it("asks again for the Buyback Price when a request for it never answers, and still shows Ana her Card", async () => {
    Object.assign(BUYBACK_WAIT, { requestMs: 20, gapMs: 1 });
    const answers = [new Promise<Response>(() => {}), json({ available: true, amount: 51_000_000 })];
    stubPackServer({ price: () => answers.shift() ?? json({ available: false }) });
    const reveal = await ripPack(wallet, PACK, () => undefined);
    expect(reveal).toMatchObject({ card: { address: CARD }, buyback: 51_000_000n });
  });

  it("stops waiting for a Buyback Price that is never answered, and still shows Ana her Card without one", async () => {
    Object.assign(BUYBACK_WAIT, { requestMs: 5, gapMs: 1, wholeMs: 60 });
    stubPackServer({ price: () => new Promise<Response>(() => {}) });
    const reveal = await ripPack(wallet, PACK, () => undefined);
    expect(reveal).toMatchObject({ card: { address: CARD }, buyback: undefined });
  });

  it("sends the same browser key with the reservation and with its cancel", async () => {
    const server = stubPackServer();
    const declined = {
      ...(wallet as object),
      signTransaction: async () => Promise.reject(new Error("User rejected")),
    };
    await expect(ripPack(declined as never, PACK, () => undefined)).rejects.toThrow();
    await vi.waitFor(() => expect(urls(server)).toContain("POST /api/purchases/cancel"));
    const [reserve, cancel] = [server.calls[0], server.calls.find((c) => c.url.endsWith("/cancel"))];
    expect(reserve?.holder).toMatch(/^[0-9a-f]{32}$/);
    expect(cancel?.holder).toBe(reserve?.holder);
    expect(cancel?.body).toMatchObject({ id: "p".repeat(32), network: "devnet" });
    expect(urls(server)).not.toContain("POST /api/cc/submitTransaction");
  });

  const refusals: [string, number, string][] = [
    ["PURCHASE_OPEN", 409, "Your last pack is still opening."],
    ["HOLD_OPEN", 409, "A pack is already being bought in another tab. Finish it there first."],
    ["PRICE_CHANGED", 409, "This pack's price has changed. Reload the page and try again."],
    ["PACKS_PAUSED", 503, "Packs are paused for a moment. Nothing was paid. Try again."],
    ["PACK_TEMPLATE", 502, "Packs are paused for a moment. Nothing was paid. Try again."],
  ];
  it.each(refusals)(
    "a reservation refused with %s reads plainly and the wallet is never asked",
    async (code, status, sentence) => {
      const signTransaction = vi.fn(async (tx: Uint8Array) => tx);
      stubPackServer({ reserve: () => json({ error: "x", code }, status) });
      const error = await ripPack(
        { ...(wallet as object), signTransaction } as never,
        PACK,
        () => undefined,
      ).catch((e) => e);
      expect(describeError(error)).toBe(sentence);
      expect(signTransaction).not.toHaveBeenCalled();
    },
  );

  it("when the server refuses the signed payment, says only that Kasor did not send it, and gives the reservation back", async () => {
    const server = stubPackServer({
      submit: () => json({ error: "Kasor did not send this payment.", code: "HOLD_OVER", retry: false }, 409),
    });
    const error = await ripPack(wallet, PACK, () => undefined).catch((e) => e);
    expect(describeError(error)).toBe(`${NOT_SENT} Code: HOLD_OVER.`);
    expect(describeError(error)).not.toMatch(/not bought|nothing was paid/i);
    await vi.waitFor(() => expect(urls(server)).toContain("POST /api/purchases/cancel"));
  });

  // Ailton's phone has no console: the check that refused a composed payment is named on the page.
  it("names the check that refused the payment after its words, and still gives the reservation back", async () => {
    const server = stubPackServer({
      submit: () =>
        json(
          {
            error: "Kasor did not send this payment.",
            code: "NOT_THIS_PAYMENT",
            check: "blockhash",
            retry: false,
          },
          409,
        ),
    });
    const error = await ripPack(wallet, PACK, () => undefined).catch((e) => e);
    expect(describeError(error)).toBe(`${NOT_SENT} Code: blockhash.`);
    expect(notSent(error)).toBe(true);
    await vi.waitFor(() => expect(urls(server)).toContain("POST /api/purchases/cancel"));
  });

  it("names the hold it found when the submit's answer was lost and the reservation is no longer live", async () => {
    stubPackServer({
      submit: () =>
        json({ error: "The Solana network did not answer.", code: "BLOCKHASH", retry: true }, 503),
      views: [view({ payment: "unsigned", hold: "lapsed" })],
    });
    const error = await ripPack(wallet, PACK, () => undefined).catch((e) => e);
    expect(describeError(error)).toBe(`${NOT_SENT} Code: hold-lapsed.`);
  });

  it("stops following a Pack the server says cannot open now, so its words show at once", async () => {
    const stuck = { kind: "not-covered" as const, tryUntil: 7_200_000, refundBy: 11_400_000 };
    stubPackServer({ views: [view({ payment: "paid", signature: "sig", stuck })] });
    const error = await ripPack(wallet, PACK, () => undefined).catch((e) => e);
    expect(error).toBeInstanceOf(PackStillOpening);
  }, 5000);

  it("when the submit gets no answer, asks the server what it holds instead of guessing", async () => {
    const server = stubPackServer({
      submit: () => Promise.reject(new TypeError("Failed to fetch")),
      views: [view({ payment: "accepted" }), withCard()],
    });
    const reveal = await ripPack(wallet, PACK, () => undefined);
    expect(reveal.card.address).toBe(CARD);
    expect(urls(server).filter((u) => u === "POST /api/cc/submitTransaction").length).toBe(1);
  });

  it("sends the same bytes again when the server holds nothing yet and the reservation is still live", async () => {
    let tries = 0;
    const server = stubPackServer({
      submit: () =>
        ++tries === 1 ? json({ error: "busy", code: "TOO_MANY" }, 429) : json({ purchase: view() }, 202),
      views: [view({ payment: "unsigned", hold: "live" }), withCard()],
    });
    await ripPack(wallet, PACK, () => undefined);
    const submits = server.calls.filter((c) => c.url.endsWith("/submitTransaction"));
    expect(submits.length).toBe(2);
    expect(submits[1]?.body).toEqual(submits[0]?.body);
  });

  it("reads Nothing was paid only from the server's verdict", async () => {
    stubPackServer({ views: [view(), view({ payment: "expired", locksWallet: false })] });
    const error = await ripPack(wallet, PACK, () => undefined).catch((e) => e);
    expect(describeError(error)).toBe(NOTHING_PAID);
  });

  it("shows a Card the server has checked on chain even before its delivery is final", async () => {
    stubPackServer({ views: [withCard("https://x/a", false)] });
    const known: string[] = [];
    const reveal = await ripPack(wallet, PACK, () => undefined, {
      onCard: (card) => known.push(card.address),
    });
    expect(known).toEqual([CARD]);
    expect(reveal.card.address).toBe(CARD);
  });

  it("N8: when the server never answers the submit, promises nothing and does not cancel", async () => {
    const server = stubPackServer({
      submit: () => Promise.reject(new TypeError("Failed to fetch")),
      views: [],
    });
    vi.useFakeTimers();
    const rip = ripPack(wallet, PACK, () => undefined).catch((e) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    const error = await rip;
    vi.useRealTimers();
    expect(describeError(error)).toBe(UNCONFIRMED);
    expect(describeError(error)).not.toMatch(/will appear/);
    expect(urls(server)).not.toContain("POST /api/purchases/cancel");
  });

  it("13: after the rip stopped waiting, the page still learns that nothing was paid", async () => {
    stubPackServer({ views: [view(), view({ payment: "expired", locksWallet: false })] });
    expect(await awaitVerdict("p".repeat(32), 5000, 1)).toBe("nothing-paid");
    stubPackServer({ views: [view(), withCard()] });
    expect(await awaitVerdict("p".repeat(32), 5000, 1)).toBe("settled");
    stubPackServer({ views: [view({ payment: "paid", resolution: "refunded" })] });
    expect(await awaitVerdict("p".repeat(32), 5000, 1)).toBe("settled");
    stubPackServer({
      views: [withCard("https://x/a", false), view({ payment: "failed", locksWallet: false })],
    });
    expect(await awaitVerdict("p".repeat(32), 5000, 1)).toBe("nothing-paid");
    stubPackServer({ views: [view()] });
    expect(await awaitVerdict("p".repeat(32), 20, 1)).toBeUndefined();
  });

  it("N6: a reservation whose answer was lost is asked for again under the same attempt, never as a second one", async () => {
    let calls = 0;
    const server = stubPackServer();
    const first = server.reserve;
    server.reserve = () => {
      calls++;
      if (calls === 1) throw new TypeError("Failed to fetch");
      if (calls === 2) return new Response(JSON.stringify({ code: "IN_PROGRESS" }), { status: 409 });
      return first();
    };
    vi.useFakeTimers();
    const rip = ripPack(wallet, PACK, () => undefined);
    await vi.advanceTimersByTimeAsync(30_000);
    vi.useRealTimers();
    await rip;
    const attempts = server.calls.filter((c) => c.url.endsWith("/generatePack")).map((c) => c.body?.attempt);
    expect(attempts.length).toBe(3);
    expect(new Set(attempts).size).toBe(1);
  });

  it("N6: a 200 whose body was cut off is asked for again under the same attempt, not shown as an error", async () => {
    let calls = 0;
    const server = stubPackServer();
    const first = server.reserve;
    server.reserve = () => (++calls === 1 ? new Response('{"transac', { status: 200 }) : first());
    vi.useFakeTimers();
    const rip = ripPack(wallet, PACK, () => undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    expect((await rip).card.address).toBe(CARD);
    const attempts = server.calls.filter((c) => c.url.endsWith("/generatePack")).map((c) => c.body?.attempt);
    expect(attempts.length).toBe(2);
    expect(new Set(attempts).size).toBe(1);
  });

  it("N6: an allowance refusal on a repeat of the same reservation is waited out, not shown as too many requests", async () => {
    let calls = 0;
    const server = stubPackServer();
    const first = server.reserve;
    server.reserve = () =>
      ++calls < 3 ? new Response(JSON.stringify({ code: "TOO_MANY" }), { status: 429 }) : first();
    vi.useFakeTimers();
    const rip = ripPack(wallet, PACK, () => undefined);
    await vi.advanceTimersByTimeAsync(20_000);
    vi.useRealTimers();
    expect((await rip).card.address).toBe(CARD);
    expect(calls).toBe(3);
  });
});

it("waits through a deployment without replacing the attempt, signing twice or changing signed bytes", async () => {
  vi.useFakeTimers();
  try {
    const server = stubPackServer();
    const ready = server.reserve;
    const submitted = server.submit;
    const held = () => json({ code: "ORIGIN_HELD" }, 503);
    server.reserve = vi.fn(ready).mockImplementationOnce(held);
    server.submit = vi.fn(submitted).mockImplementationOnce(held);
    const signTransaction = vi.fn(async (tx: Uint8Array) => tx);
    const stage = vi.fn();
    const rip = ripPack({ ...(wallet as object), signTransaction } as never, PACK, stage);
    await vi.advanceTimersByTimeAsync(0);
    expect(stage).toHaveBeenCalledWith("reconnecting");
    expect(signTransaction).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(7600);
    expect((await rip).purchaseId).toBe("p".repeat(32));
    expect(signTransaction).toHaveBeenCalledOnce();
    expect(server.calls[0]).toEqual(server.calls[1]);
    expect(server.calls[2]).toEqual(server.calls[3]);
  } finally {
    vi.useRealTimers();
  }
});

it("replays an explicitly held checkout but never repeats an ambiguous checkout write", async () => {
  const { checkoutApi } = await import("../src/lib/checkout/api");
  vi.useFakeTimers();
  try {
    const request = vi
      .fn()
      .mockResolvedValueOnce(json({ code: "ORIGIN_HELD" }, 503))
      .mockResolvedValueOnce(json({ session: { id: "original" } }))
      .mockResolvedValueOnce(json({ code: "ORIGIN_UNREACHABLE" }, 503));
    vi.stubGlobal("fetch", request);
    const kept = checkoutApi.keep("original");
    await vi.advanceTimersByTimeAsync(3800);
    await expect(kept).resolves.toEqual({ id: "original" });
    await expect(checkoutApi.keep("original")).rejects.toMatchObject({ code: "ORIGIN_UNREACHABLE" });
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it("waits out gateway gaps and refreshes the reservation only after the server ends the hold", async () => {
  vi.useFakeTimers();
  try {
    const server = stubPackServer();
    server.reserve = vi
      .fn(server.reserve)
      .mockImplementationOnce(() => json({ code: "ORIGIN_UNREACHABLE" }, 503))
      .mockImplementationOnce(() => json({ code: "RESERVATION_EXPIRED" }, 409));
    const signTransaction = vi.fn(async (tx: Uint8Array) => tx);
    const stage = vi.fn();
    const rip = ripPack({ ...(wallet as object), signTransaction } as never, PACK, stage);
    await vi.advanceTimersByTimeAsync(3800);
    await rip;
    expect(stage).toHaveBeenCalledWith("reconnecting");
    expect(server.calls[0]).toEqual(server.calls[1]);
    expect(server.calls[2]?.body?.attempt).not.toBe(server.calls[1]?.body?.attempt);
    expect(signTransaction).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["fails", () => json({ error: "upstream" }, 502)],
  ["has no price for 20 seconds", () => json({ available: false })],
])("delivers a paid Pack's Card with no price when its Buyback Price read %s", async (_, price) => {
  vi.useFakeTimers();
  try {
    stubPackServer({ price });
    const stage = vi.fn();
    const result = followPurchase("p".repeat(32), stage);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toMatchObject({
      card: { address: CARD, name: "Zoro" },
      buyback: undefined,
      buybackEndsAt: undefined,
      paymentSignature: "sig",
      purchaseId: "p".repeat(32),
    });
    expect(stage).toHaveBeenLastCalledWith("pricing");
  } finally {
    vi.useRealTimers();
  }
});

it("shows a waiting message on a gateway gap while reading an existing payment", async () => {
  vi.useFakeTimers();
  try {
    stubPackServer();
    const fetch = vi
      .mocked(globalThis.fetch)
      .mockResolvedValueOnce(json({ code: "ORIGIN_UNREACHABLE" }, 503));
    const stage = vi.fn();
    const result = followPurchase("p".repeat(32), stage);
    await vi.advanceTimersByTimeAsync(3800);
    expect((await result).purchaseId).toBe("p".repeat(32));
    expect(stage).toHaveBeenCalledWith("reconnecting");
    expect(fetch.mock.calls[0]?.[0]).toBe(fetch.mock.calls[1]?.[0]);
  } finally {
    vi.useRealTimers();
  }
});
