import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as cardRead } from "../src/app/api/attest/card/route";
import { POST as preflight } from "../src/app/api/attest/preflight/route";
import { POST as attest } from "../src/app/api/attest/route";
import { resetAttestorDepsForTests } from "../src/server/attestor";

const input = {
  player: "11111111111111111111111111111111",
  card: "So11111111111111111111111111111111111111112",
};
const send = (route: typeof attest, body: unknown, headers: Record<string, string> = {}) =>
  route(new Request("http://localhost/api/attest", { method: "POST", body: JSON.stringify(body), headers }));
beforeEach(() => {
  resetAttestorDepsForTests();
  vi.stubEnv("ATTESTOR_KEY", undefined);
  vi.stubEnv("ATTESTOR_KEY_FILE", undefined);
  vi.stubEnv("ALLOWED_PLAYERS", "*");
  vi.stubEnv("CC_ALLOWANCE_CHECK", "off");
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetAttestorDepsForTests();
});
it.each(["missing", "unreadable"])(
  "gives the same configuration failure as signing for a %s key",
  async (state) => {
    if (state === "unreadable") vi.stubEnv("ATTESTOR_KEY_FILE", "/not/a/real/key.json");
    const expected = await send(attest, { ...input, principal: "1000000", quote: {} });
    const response = await send(cardRead, input);
    expect(expected.status).toBe(503);
    expect(response.status).toBe(expected.status);
    expect(await response.json()).toEqual(await expected.json());
  },
);
it("refuses fields besides player and card before asking the service", async () => {
  const response = await send(cardRead, { ...input, price: 1 });
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ ok: false, kind: "refused", reason: "invalid-request" });
});
it.each([
  ["attest", attest],
  ["preflight", preflight],
  ["card", cardRead],
] as const)("%s bounds declared and streamed bodies to 16 KiB in bytes", async (_, route) => {
  expect((await send(route, {}, { "content-length": "16385" })).status).toBe(413);
  expect((await send(route, "é".repeat(8192))).status).toBe(413);
  expect((await send(route, "é".repeat(8191))).status).toBe(400);
});
