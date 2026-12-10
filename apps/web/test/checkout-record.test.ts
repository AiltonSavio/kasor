import { describe, expect, it } from "vitest";
import { recordReply } from "@/server/checkout/record";
import type { RipRecord } from "@/server/checkout/routes";

// The fee record Kasor pays apps' shares from: read from the running server, which alone holds the purchase records,
// with the operator's key; never by a visitor or an app.
const KEY = "operator-key-0123456789";
const rip = (app: string, openedAt: string, share: string): RipRecord => ({
  app,
  session: `${app}-${openedAt}`,
  openedAt: Date.parse(openedAt),
  reference: null,
  wallet: "2C4tbt72NHPzWHUA9JKt1eKLhrs4aUXwaicwa3s44bs6",
  pack: "pokemon_25",
  price: "25000000",
  paymentSignature: "sig",
  packFeeBps: 200,
  packFee: "500000",
  share,
  state: "sold",
});
const RIPS = [
  rip("perps", "2026-12-10T10:00:00Z", "250000"),
  rip("casino", "2026-12-10T11:00:00Z", "500000"),
  rip("perps", "2026-12-11T09:00:00Z", "250000"),
];
const ask = (query: string, key?: string) =>
  new Request(`http://localhost/api/internal/checkout-rips${query}`, {
    headers: key ? { authorization: `Bearer ${key}` } : {},
  });
const record = async (app?: string) => RIPS.filter((r) => !app || r.app === app);

describe("the operator's fee record", () => {
  it("lists every app's paid rips in the dates asked, and what each app is owed", async () => {
    const res = await recordReply(ask("?from=2026-12-10&to=2026-12-11", KEY), { key: KEY, record });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rips.map((r: RipRecord) => r.session)).toEqual([
      "perps-2026-12-10T10:00:00Z",
      "casino-2026-12-10T11:00:00Z",
    ]);
    expect(body.owed).toEqual({ perps: { rips: 1, share: "250000" }, casino: { rips: 1, share: "500000" } });
    expect(body.decimals).toBe(6);
  });

  it("reads one app's rips when asked", async () => {
    const body = await (await recordReply(ask("?app=perps", KEY), { key: KEY, record })).json();
    expect(body.owed).toEqual({ perps: { rips: 2, share: "500000" } });
  });

  it("is not there without the operator's key set, and refuses a missing or wrong key", async () => {
    expect((await recordReply(ask("", KEY), { key: undefined, record })).status).toBe(404);
    expect((await recordReply(ask(""), { key: KEY, record })).status).toBe(401);
    expect((await recordReply(ask("", `${KEY}x`), { key: KEY, record })).status).toBe(401);
  });

  it("refuses dates it cannot read", async () => {
    expect((await recordReply(ask("?from=soon", KEY), { key: KEY, record })).status).toBe(400);
  });
});
