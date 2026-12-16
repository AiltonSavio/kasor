import { afterEach, expect, it, vi } from "vitest";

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

const draw = (body: Record<string, unknown>) =>
  new Request("http://x/api/attest", {
    method: "POST",
    body: JSON.stringify({ card: "C", player: "Ana", principal: "10", quote: {}, ...body }),
  });

it("refuses a direct attempt to finance a Split seat while lending on token pages is off", async () => {
  const { POST } = await import("@/app/api/attest/route");
  const response = await POST(
    draw({ split: { split: "So11111111111111111111111111111111111111112", answer: 0 } }),
  );
  expect(response.status).toBe(422);
  expect(attested.calls).toBe(0);
});

it.each(["mainnet", "devnet"])("refuses bet fields before forwarding a Draw on %s", async (network) => {
  vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
  vi.resetModules();
  try {
    const { POST } = await import("@/app/api/attest/route");
    for (const extra of [{ swap: { market: "M", side: "yes", minOutput: "1" } }, { bet: null }]) {
      const response = await POST(draw(extra));
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ ok: false, kind: "refused", reason: "invalid-request" });
      expect(attested.calls).toBe(0);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it("mainnet never forwards an ordinary Borrow request to the signer", async () => {
  vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
  vi.resetModules();
  try {
    const { POST } = await import("@/app/api/attest/route");
    const response = await POST(draw({}));
    expect.soft(attested.calls).toBe(0);
    expect(response.status).toBe(404);
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
