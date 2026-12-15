import { afterEach, describe, expect, it, vi } from "vitest";
import { HIDE_HEADER } from "../src/server/country";

const attested = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/server/attestor", () => ({
  attestDraw: vi.fn(async () => {
    attested.calls += 1;
    return { ok: true, transaction: "tx", draw: { player: "Ana" } };
  }),
}));
vi.mock("@/server/referrals/runtime", () => ({ referralStore: () => undefined }));

afterEach(() => {
  attested.calls = 0;
});

const draw = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  new Request("http://x/api/attest", {
    method: "POST",
    headers,
    body: JSON.stringify({ card: "C", player: "Ana", principal: "10", quote: {}, ...body }),
  });

describe("a Draw from a country where prediction markets are hidden", () => {
  it("is refused when it carries a bet, before the Attestor is asked", async () => {
    const { POST } = await import("@/app/api/attest/route");
    const res = await POST(draw({ swap: { market: "M" } }, { [HIDE_HEADER]: "predictions" }));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      ok: false,
      kind: "refused",
      reason: "predictions-not-offered",
      message: "Prediction markets are not offered where you are.",
    });
    expect(attested.calls).toBe(0);
  });

  it("is attested when it carries none", async () => {
    const { POST } = await import("@/app/api/attest/route");
    expect((await POST(draw({}, { [HIDE_HEADER]: "predictions" }))).status).toBe(200);
  });

  it("with a bet is attested everywhere else", async () => {
    const { POST } = await import("@/app/api/attest/route");
    expect((await POST(draw({ swap: { market: "M" } }))).status).toBe(200);
  });
});

it("refuses a direct attempt to finance a Split seat while lending on token pages is off", async () => {
  const { POST } = await import("@/app/api/attest/route");
  const response = await POST(
    draw({ split: { split: "So11111111111111111111111111111111111111112", answer: 0 } }),
  );
  expect(response.status).toBe(422);
  expect(attested.calls).toBe(0);
});
