import { beforeEach, describe, expect, it } from "vitest";
import { createDemoServer } from "../src/server";

const KASOR = "http://kasor.test";
const KEY = "demo-key";
/** A one-pixel PNG: the app's logo as the look takes it. */
const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQMAAAAl21bKAAAAA1BMVEV8XP/BnVE7AAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==";

type Session = { swapUnverified?: true; state: string; sale?: { amount: string }; claimed: boolean };

/** Kasor's checkout API as far as the demo uses it: it holds sessions and lets each sold one be claimed once. */
function fakeKasor() {
  const sessions = new Map<string, Session>();
  const seen: { method: string; path: string; key: string | null; body: unknown }[] = [];
  const answer = (status: number, body: unknown) => Response.json(body, { status });
  const receipt = (id: string, s: Session) => ({
    id,
    state: s.state,
    swapUnverified: s.swapUnverified,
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
const CONFIG = {
  kasorUrl: KASOR,
  app: "demo-perps",
  key: KEY,
  returnUrl: "http://localhost:5174/",
  logo: LOGO,
};
beforeEach(() => {
  kasor = fakeKasor();
  demo = createDemoServer({ ...CONFIG, fetch: kasor.fetch });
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

  it("opens the session in the look its page's switches set, with the app's own logo", async () => {
    const { body } = await post("/api/session", {
      look: { reveal: "none", ribbon: "hide", packImage: "logo" },
    });
    expect(body).toEqual({ session: "s1" });
    expect(kasor.seen[0]?.body).toMatchObject({ look: { reveal: "none", ribbon: "hide", packImage: LOGO } });
    expect(kasor.seen[0]?.body).not.toHaveProperty("look.cardBack");
    await post("/api/session", { look: { reveal: "fade" } });
    expect(kasor.seen[1]?.body).toMatchObject({ look: {} });
  });

  it("checks its look before Kasor does: a logo that is no image never leaves the app", async () => {
    const broken = createDemoServer({ ...CONFIG, logo: "https://demo.test/logo.png", fetch: kasor.fetch });
    const res = await broken.handle(
      new Request("http://demo.test/api/session", {
        method: "POST",
        body: JSON.stringify({ look: { cardBack: "logo" } }),
      }),
    );
    expect(res?.status).toBe(500);
    expect(await res?.json()).toEqual({
      error: "look.cardBack must be a PNG, WebP or JPEG data URL (data:image/png;base64,...)",
    });
    expect(kasor.seen).toHaveLength(0);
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

it("leaves the balance unchanged on claim and replay of an unresolved swap", async () => {
  await post("/api/session");
  kasor.sessions.set("s1", {
    state: "sold",
    sale: { amount: "25000000" },
    claimed: false,
    swapUnverified: true,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await post("/api/credit", { session: "s1" })).body).toEqual({
      state: "sold",
      credited: "0",
      balance: "1000000000",
      swapUnverified: true,
    });
  }
});
