import { beforeEach, describe, expect, it } from "vitest";
import { createDemoServer } from "../src/server";

const KASOR = "http://kasor.test";
const KEY = "demo-key";

type Session = { state: string; sale?: { amount: string }; claimed: boolean };

/** Kasor's checkout API as far as the demo uses it: it holds sessions and lets each sold one be claimed once. */
function fakeKasor() {
  const sessions = new Map<string, Session>();
  const seen: { method: string; path: string; key: string | null; body: unknown }[] = [];
  const answer = (status: number, body: unknown) => Response.json(body, { status });
  const receipt = (id: string, s: Session) => ({
    id,
    state: s.state,
    sale: s.sale ? { ...s.sale, decimals: 6 } : null,
    claimedAt: s.claimed ? 1 : null,
  });
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const key = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? null;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    seen.push({ method: init?.method ?? "GET", path, key, body });
    if (key !== KEY) return answer(401, { code: "WRONG_KEY" });
    if (path === "/api/checkout/sessions") {
      const id = `s${sessions.size + 1}`;
      sessions.set(id, { state: "opened", claimed: false });
      return answer(201, { session: { id } });
    }
    const [, id, action] = path.match(/^\/api\/checkout\/sessions\/([^/]+)\/(\w+)$/) ?? [];
    const s = id ? sessions.get(id) : undefined;
    if (!id || !s) return answer(404, { code: "NOT_FOUND" });
    if (action !== "claim") return answer(404, { code: "NOT_FOUND" });
    if (s.claimed) return answer(409, { code: "ALREADY_CLAIMED", receipt: receipt(id, s) });
    if (s.state !== "sold") return answer(409, { code: "NOT_SOLD", receipt: receipt(id, s) });
    s.claimed = true;
    return answer(200, { receipt: receipt(id, s) });
  };
  return { sessions, seen, fetch: fetch as typeof globalThis.fetch };
}

let kasor: ReturnType<typeof fakeKasor>;
let demo: ReturnType<typeof createDemoServer>;
beforeEach(() => {
  kasor = fakeKasor();
  demo = createDemoServer({
    kasorUrl: KASOR,
    app: "demo-perps",
    key: KEY,
    returnUrl: "http://localhost:5174/",
    fetch: kasor.fetch,
  });
});

const post = async (path: string, body: unknown = {}) => {
  const res = await demo.handle(
    new Request(`http://localhost:5174${path}`, { method: "POST", body: JSON.stringify(body) }),
  );
  return { status: res?.status, body: (await res?.json()) as Record<string, unknown> };
};

describe("the demo perps app's server", () => {
  it("opens a session with its key, for its own account and return address", async () => {
    const { body } = await post("/api/session");
    expect(body).toEqual({ session: "s1" });
    expect(kasor.seen[0]).toMatchObject({
      method: "POST",
      path: "/api/checkout/sessions",
      key: KEY,
      body: { app: "demo-perps", returnUrl: "http://localhost:5174/", reference: "demo-account" },
    });
  });

  it("credits a sold session by the amount Kasor verified, once", async () => {
    await post("/api/session");
    kasor.sessions.set("s1", { state: "sold", sale: { amount: "31000000" }, claimed: false });
    expect((await post("/api/credit", { session: "s1" })).body).toEqual({
      state: "sold",
      credited: "31000000",
      balance: "1031000000",
    });
    expect((await post("/api/credit", { session: "s1" })).body).toEqual({
      state: "sold",
      credited: "0",
      balance: "1031000000",
    });
  });

  it("credits nothing for a kept or unfinished session, whatever the window said", async () => {
    await post("/api/session");
    kasor.sessions.set("s1", { state: "kept", claimed: false });
    expect((await post("/api/credit", { session: "s1", amount: "999000000" })).body).toEqual({
      state: "kept",
      credited: "0",
      balance: "1000000000",
    });
  });

  it("passes no request it does not own", async () => {
    expect(await demo.handle(new Request("http://localhost:5174/src/main.ts"))).toBeUndefined();
  });
});
