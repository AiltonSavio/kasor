import { describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ bound: [] as unknown[], store: "store" as string | undefined }));
vi.mock("@/server/referrals/runtime", () => ({ referralStore: () => hoisted.store }));
vi.mock("@/server/referrals/bind", () => ({
  bindDraw: (store: unknown, input: unknown) => hoisted.bound.push({ store, input }),
}));

const outcome = {
  ok: true,
  transaction: "tx",
  draw: { card: "C", loan: "L", player: "Ana", principal: "10", fee: "1" },
};

describe("binding an attested Draw to a referral code", () => {
  it("on the Worker goes to the server that keeps the referrals", async () => {
    const { bindAttestedDraw, REFERRAL_BIND_PATH } = await import("../src/server/referrals/bindAttested");
    const sent: Request[] = [];
    const origin = {
      fetch: async (request: Request) => {
        sent.push(request);
        return new Response(null, { status: 204 });
      },
    };
    await bindAttestedDraw({ ref: "cardsio", outcome }, origin);
    expect(new URL(sent[0]?.url ?? "").pathname).toBe(REFERRAL_BIND_PATH);
    expect(await sent[0]?.json()).toEqual({ ref: "cardsio", outcome });
    expect(hoisted.bound).toEqual([]);
  });

  it("asks that server nothing for a Draw that came with no code, and reports a bind it refused", async () => {
    const { bindAttestedDraw } = await import("../src/server/referrals/bindAttested");
    const fetchFn = vi.fn(async () => new Response(null, { status: 500 }));
    await bindAttestedDraw({ ref: undefined, outcome }, { fetch: fetchFn });
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(bindAttestedDraw({ ref: "cardsio", outcome }, { fetch: fetchFn })).rejects.toThrow(
      "the referral server answered 500",
    );
  });

  it("is written by the server that keeps the referrals when the Worker asks", async () => {
    const { POST } = await import("../src/app/api/internal/referral-borrow/route");
    const ask = (body: unknown) =>
      POST(new Request("http://origin/x", { method: "POST", body: JSON.stringify(body) }));
    expect((await ask({ ref: "cardsio", outcome })).status).toBe(204);
    expect(hoisted.bound).toEqual([{ store: "store", input: { ref: "cardsio", outcome } }]);
    expect((await ask({ ref: "cardsio" })).status).toBe(400);
    hoisted.store = undefined;
    expect((await ask({ ref: "cardsio", outcome })).status).toBe(404);
  });
});
