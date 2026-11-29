import { describe, expect, it } from "vitest";
import { GET as dataRoute } from "../src/app/api/cards/[card]/data/route";
import { GET as pictureRoute } from "../src/app/api/cards/[card]/picture/route";
import { CARD_ROUTE_MAX_PER_MINUTE, createCardRouteGate } from "../src/server/cardRouteGate";

const from = (ip: string | undefined) =>
  new Request("http://localhost/api/cards/x/picture", {
    headers: ip ? { "x-forwarded-for": `${ip}, 10.0.0.1` } : {},
  });

// Re-review: neither Card route had a limit, so one browser could make our server ask Collector Crypt without end.
describe("how often one address may ask the Card routes", () => {
  it("lets through its limit in a minute, then refuses with 429 and when to try again; other addresses are not affected", () => {
    let now = 0;
    const gate = createCardRouteGate({ max: 3, now: () => now });
    for (let i = 0; i < 3; i++) expect(gate(from("1.1.1.1"))).toBeUndefined();
    const refused = gate(from("1.1.1.1"));
    expect(refused?.status).toBe(429);
    expect(refused?.headers.get("retry-after")).toBe("60");
    expect(gate(from("2.2.2.2"))).toBeUndefined();
    now = 60_001;
    expect(gate(from("1.1.1.1"))).toBeUndefined();
  });

  it("leaves room for Your Cards, which asks once per Card: more than the image route's 60 a minute", () => {
    expect(CARD_ROUTE_MAX_PER_MINUTE).toBeGreaterThanOrEqual(240);
  });

  it("both routes count against it, before anything is read", async () => {
    const ip = "9.9.9.9";
    // a made-up address answers 404 without asking Collector Crypt, so this spends the allowance and nothing else
    const params = { params: Promise.resolve({ card: "not-a-card" }) };
    for (let i = 0; i < CARD_ROUTE_MAX_PER_MINUTE; i++) {
      const res = await (i % 2 ? dataRoute : pictureRoute)(from(ip), params);
      expect(res.status).toBe(404);
    }
    expect((await pictureRoute(from(ip), params)).status).toBe(429);
    expect((await dataRoute(from(ip), params)).status).toBe(429);
    expect((await dataRoute(from("8.8.8.8"), params)).status).toBe(404);
  });
});
