// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ bound: [] as unknown[] }));
vi.mock("@/server/attestor", () => ({
  attestDraw: vi.fn(async () => ({ ok: true, transaction: "tx", draw: { player: "Ana" } })),
}));
vi.mock("@/server/referrals/runtime", () => ({ referralStore: () => "store" }));
vi.mock("@/server/referrals/bind", () => ({
  bindDraw: (store: unknown, input: unknown) => hoisted.bound.push({ store, input }),
}));

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  hoisted.bound.length = 0;
});

describe("a visit with ?ref=", () => {
  it("keeps the code and takes it out of the address, leaving the rest", async () => {
    window.history.replaceState(null, "", "/packs?c=onepiece&ref=CardsIO#top");
    const { ReferralCapture } = await import("@/components/ReferralCapture");
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<ReferralCapture />));
    expect(`${location.pathname}${location.search}${location.hash}`).toBe("/packs?c=onepiece#top");
    const { currentReferral } = await import("@/lib/referral");
    expect(currentReferral()).toBe("cardsio");
    act(() => root.unmount());
  });
});

describe("the Draw's attestation", () => {
  it("carries the code the browser keeps", async () => {
    const { captureReferral } = await import("@/lib/referral");
    captureReferral("?ref=cardsio");
    const fetchFn = vi.fn(async () => Response.json({ ok: false }));
    vi.stubGlobal("fetch", fetchFn);
    const { requestAttestedDraw } = await import("@/lib/draw");
    await requestAttestedDraw({
      card: "Card" as never,
      player: "Ana" as never,
      principal: 10n,
      quote: {} as never,
      shown: { termsVersion: 1, maxFee: 1n, minDeadline: 0n },
    });
    const body = JSON.parse(String((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.ref).toBe("cardsio");
  });

  it("is bound by the attest route when the Attestor signed it", async () => {
    const { POST } = await import("@/app/api/attest/route");
    const res = await POST(
      new Request("http://x/api/attest", {
        method: "POST",
        headers: { "x-forwarded-for": "9.9.9.9" },
        body: JSON.stringify({ card: "C", player: "Ana", principal: "10", quote: {}, ref: "cardsio" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(hoisted.bound).toEqual([
      {
        store: "store",
        input: { ref: "cardsio", outcome: { ok: true, transaction: "tx", draw: { player: "Ana" } } },
      },
    ]);
  });
});

it("withholds the signed Draw if the referral cannot be recorded during a hold", async () => {
  const host = await import("@/server/host");
  const origin = vi.spyOn(host, "originServer").mockReturnValue({
    fetch: async () => new Response(null, { status: 503, headers: { "x-kasor-held": "1" } }),
  });
  try {
    const { POST } = await import("@/app/api/attest/route");
    const res = await POST(
      new Request("http://x/api/attest", {
        method: "POST",
        body: JSON.stringify({ card: "C", player: "Ana", principal: "10", quote: {}, ref: "cardsio" }),
      }),
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("3");
    const body = await res.json();
    expect(body.code).toBe("ORIGIN_HELD");
    expect(body.transaction).toBeUndefined();
  } finally {
    origin.mockRestore();
  }
});

it("logs a non-held referral failure and still returns the signed Draw", async () => {
  const host = await import("@/server/host");
  const origin = vi.spyOn(host, "originServer").mockReturnValue({
    fetch: async () => new Response(null, { status: 503 }),
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const { POST } = await import("@/app/api/attest/route");
    const res = await POST(
      new Request("http://x/api/attest", {
        method: "POST",
        body: JSON.stringify({ card: "C", player: "Ana", principal: "10", quote: {}, ref: "cardsio" }),
      }),
    );
    expect(log).toHaveBeenCalledWith(expect.stringContaining("referral-bind"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, transaction: "tx" });
  } finally {
    origin.mockRestore();
    log.mockRestore();
  }
});
