import { describe, expect, it } from "vitest";
import { createDemoRoutes } from "@/server/checkout/demo";

// The demo app on Kasor's own site: its server half opens sessions and claims them with the demo app's key, the way an
// integrating app's server does, but in the same process as the checkout.
const KEY = "demo-key-123";
type Seen = { method: string; path: string; auth: string | null; body: unknown; visitor: string | null };

function checkout(answers: Record<string, { status: number; body: unknown }>) {
  const seen: Seen[] = [];
  const handle = async (request: Request) => {
    const path = new URL(request.url).pathname;
    const text = await request.text();
    seen.push({
      method: request.method,
      path,
      auth: request.headers.get("authorization"),
      body: text ? JSON.parse(text) : undefined,
      visitor: request.headers.get("x-real-ip"),
    });
    const answer = answers[path] ?? { status: 404, body: { code: "NOT_FOUND" } };
    return Response.json(answer.body, { status: answer.status });
  };
  return { handle, seen };
}

const post = (path: string, body: unknown) =>
  new Request(`https://kasor.test/api/checkout/demo/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "203.0.113.9" },
    body: JSON.stringify(body),
  });

describe("the demo app's server, on Kasor's site", () => {
  it("opens a session with the demo app's key for the page it returns to, passing the visitor on", async () => {
    const kasor = checkout({
      "/api/checkout/sessions": {
        status: 201,
        body: { session: { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" } },
      },
    });
    const demo = createDemoRoutes({ checkout: kasor, app: "kasor-demo", key: KEY });
    const answer = await demo.handle(
      post("session", { returnUrl: "https://kasor.test/developers/checkout/demo" }),
    );
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ session: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
    expect(kasor.seen[0]).toEqual({
      method: "POST",
      path: "/api/checkout/sessions",
      auth: `Bearer ${KEY}`,
      body: {
        app: "kasor-demo",
        returnUrl: "https://kasor.test/developers/checkout/demo",
        reference: "demo",
      },
      visitor: "203.0.113.9",
    });
  });

  it("passes the checkout's refusal on", async () => {
    const kasor = checkout({
      "/api/checkout/sessions": {
        status: 400,
        body: { code: "RETURN_NOT_ALLOWED", error: "This return address is not one the app registered." },
      },
    });
    const demo = createDemoRoutes({ checkout: kasor, app: "kasor-demo", key: KEY });
    const answer = await demo.handle(post("session", { returnUrl: "https://elsewhere.test/" }));
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ code: "RETURN_NOT_ALLOWED" });
  });

  it("credits a sold session's verified amount once, and nothing for one kept or claimed before", async () => {
    const kasor = checkout({
      "/api/checkout/sessions/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/claim": {
        status: 200,
        body: { receipt: { state: "sold", sale: { amount: "32300000" } } },
      },
      "/api/checkout/sessions/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/claim": {
        status: 409,
        body: { code: "NOT_SOLD", receipt: { state: "kept", sale: null } },
      },
      "/api/checkout/sessions/cccccccccccccccccccccccccccccccc/claim": {
        status: 409,
        body: { code: "ALREADY_CLAIMED", receipt: { state: "sold", sale: { amount: "1" } } },
      },
    });
    const demo = createDemoRoutes({ checkout: kasor, app: "kasor-demo", key: KEY });
    const credit = async (session: string) => (await demo.handle(post("credit", { session }))).json();
    expect(await credit("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toEqual({ state: "sold", credited: "32300000" });
    expect(await credit("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")).toEqual({ state: "kept", credited: "0" });
    expect(await credit("cccccccccccccccccccccccccccccccc")).toEqual({ state: "sold", credited: "0" });
    expect(kasor.seen[0]).toMatchObject({
      path: "/api/checkout/sessions/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/claim",
      auth: `Bearer ${KEY}`,
    });
  });

  it("is off without the demo app's key, and refuses a session id that is not one", async () => {
    const kasor = checkout({});
    expect(
      (
        await createDemoRoutes({ checkout: kasor, app: "kasor-demo", key: undefined }).handle(
          post("session", {}),
        )
      ).status,
    ).toBe(503);
    const demo = createDemoRoutes({ checkout: kasor, app: "kasor-demo", key: KEY });
    expect((await demo.handle(post("credit", { session: "../sessions" }))).status).toBe(400);
    expect(kasor.seen).toEqual([]);
  });
});
