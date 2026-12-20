import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { platformCalled } from "../src/server/channels/incoming";

const post = (body: unknown) =>
  new Request("http://origin/api/hooks/x", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => vi.stubEnv("KASOR_HOST", "origin"));
afterEach(() => vi.unstubAllEnvs());

describe("the origin's answer to a platform's call the Worker passed on", () => {
  it("answers only on the origin: the Worker's own copy of the route never takes a call the Worker did not check", async () => {
    for (const host of ["cloudflare", ""]) {
      vi.stubEnv("KASOR_HOST", host);
      expect((await platformCalled("discord", post({ type: 1 }))).status).toBe(404);
      expect((await platformCalled("telegram", post({ update_id: 1 }))).status).toBe(404);
    }
  });

  it("answers Discord's address check with a pong", async () => {
    const answer = await platformCalled("discord", post({ type: 1, application_id: "1" }));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ type: 1 });
  });

  it("takes a Telegram update and acts on nothing yet", async () => {
    const answer = await platformCalled("telegram", post({ update_id: 1 }));
    expect(answer.status).toBe(200);
  });

  it("refuses an interaction it cannot answer, an unreadable body and an unknown platform", async () => {
    expect((await platformCalled("discord", post({ type: 2 }))).status).toBe(404);
    expect(
      (await platformCalled("discord", new Request("http://origin/", { method: "POST", body: "{" }))).status,
    ).toBe(400);
    expect((await platformCalled("slack", post({}))).status).toBe(404);
  });
});
