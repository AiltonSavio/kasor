import { type Address, address } from "@solana/kit";
import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/battle-price/route";
import { type BattlePriceDeps, battlePrice } from "@/server/rooms/battlePrice";
import { ownedByOrigin } from "../worker/entry";

const key = (n: number) => address("1".repeat(31) + String.fromCharCode(64 + n));
const room = key(1);
const card = key(2);
const slot = key(3);
const quote = {
  card,
  holder: slot,
  destination: key(4),
  price: 31_000_000n,
  expiresAt: 5,
  quoteId: "7",
  verification: "AA==",
};
type View = NonNullable<Awaited<ReturnType<BattlePriceDeps["room"]>>>;
function setup(change: Partial<View> = {}) {
  const slots = [
    { memo: "cc-1:open:v1:c", limit: 11_700n },
    { memo: "cc-2:open:v1:c", limit: 11_700n },
  ] as View["slots"];
  const view = { mode: "battle", state: "Battle", values: [0n, 0n], slots, ...change } as View;
  const opened: string[] = [];
  const asked: unknown[] = [];
  const deps: BattlePriceDeps = {
    now: () => 300n,
    room: async (at: Address) => (at === room ? view : undefined),
    async openPack(memo) {
      opened.push(memo);
      return { card };
    },
    location: async () => ({ owner: slot }),
    async cardQuote(ask) {
      asked.push(ask);
      return quote;
    },
  };
  return { deps, opened, asked };
}

it("opens the Slot's own Pack and answers with the Vault's signed price", async () => {
  const { deps, opened, asked } = setup();
  expect(await battlePrice(room, 1, deps)).toEqual({ quote: { ...quote, price: "31000000" } });
  expect(opened).toEqual(["cc-2"]);
  expect(asked).toEqual([{ card, holder: slot, memo: "cc-2" }]);
});
it.each([
  ["a Mystery Pack Room", { mode: "mystery" }],
  ["a Battle whose Packs are not both paid for", { state: "Locked" }],
  ["a value already written", { values: [0n, 22_000_000n] }],
  [
    "a Battle past its value cutoff",
    {
      slots: [
        { memo: "cc-1:o", limit: 3_899n },
        { memo: "cc-2:o", limit: 3_899n },
      ],
    },
  ],
])("asks the Vault nothing for %s", async (_, change) => {
  const { deps, opened, asked } = setup(change as unknown as Partial<View>);
  expect(await battlePrice(room, 1, deps)).toEqual({ error: "NotWaiting" });
  expect([opened, asked]).toEqual([[], []]);
});
it("tells no Card of a Battle that is on time", async () => {
  const { deps, opened } = setup();
  expect(await battlePrice(room, 1, { ...deps, now: () => 179n })).toEqual({ error: "NotWaiting" });
  expect(opened).toEqual([]);
  expect(await battlePrice(room, 1, { ...deps, now: () => 180n })).toHaveProperty("quote");
});
it("asks the Vault nothing for an account that is no room", async () => {
  const { deps, opened } = setup();
  expect(await battlePrice(key(5), 0, deps)).toEqual({ error: "NotWaiting" });
  expect(opened).toEqual([]);
});
it("says to ask again while the Pack is opening, the Card is on its way or the price is not signed", async () => {
  const unseen = Object.assign(new Error("not yet"), { name: "PackPaymentNotSeen" });
  const other = Object.assign(new Error("The price names cc-9"), { name: "QuoteMemoMismatch" });
  for (const change of [
    { openPack: async () => undefined },
    { openPack: () => Promise.reject(unseen) },
    { openPack: () => Promise.reject(new Error("Unconfirmed openPack reply (500)")) },
    { location: async () => undefined },
    { cardQuote: async () => undefined },
    { cardQuote: () => Promise.reject(other) },
  ] as Partial<BattlePriceDeps>[])
    expect(await battlePrice(room, 0, { ...setup().deps, ...change })).toEqual({ waiting: true });
});
it("is answered by the Worker, so it works while the room server is down", () => {
  expect(ownedByOrigin("/api/battle-price")).toBe(false);
  expect(ownedByOrigin("/api/rooms")).toBe(true);
});
it("refuses a request that names no room or Slot, and never says the partner key", async () => {
  vi.stubEnv("CC_PARTNER_KEY", "test-partner");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL | Request) => {
    calls.push(String(url));
    return Response.json({ jsonrpc: "2.0", id: 1, result: { value: [null] } });
  });
  try {
    const ask = (body: unknown) =>
      POST(new Request("http://localhost/api/battle-price", { method: "POST", body: JSON.stringify(body) }));
    for (const bad of [null, {}, { room, index: 2 }, { room: "x", index: 0 }, { room: [room], index: 0 }])
      expect((await ask(bad)).status).toBe(400);
    expect(calls).toEqual([]);
    const answer = await ask({ room, index: 0 });
    const text = await answer.text();
    expect(JSON.parse(text)).toEqual({ error: "NotWaiting" });
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(`${text}${JSON.stringify([...answer.headers])}`).not.toContain("test-partner");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
