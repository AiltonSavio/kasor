import { afterEach, describe, expect, it, vi } from "vitest";
import { ripPack } from "../src/lib/flow";
import { ripWords, tearableStage } from "../src/lib/rip3d/words";
import { stubPackServer, view, withCard } from "./support/packServer";

afterEach(() => vi.unstubAllGlobals());

const wallet = {
  name: "test",
  address: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
  signTransaction: async (tx: Uint8Array) => tx,
} as never;
const PACK = { code: "pokemon_25", price: 25, offer: "as shown" };

describe("the stages a purchase reports", () => {
  it("reserve the Pack, ask the wallet, confirm the payment, open the Pack and price the Card", async () => {
    stubPackServer({
      views: [view(), view({ chain: { seen: "confirmed", error: false } }), withCard()],
    });
    const stages: string[] = [];
    await ripPack(wallet, PACK, (s) => stages.push(s));
    expect(stages).toEqual(["reserving", "paying", "confirming", "opening", "pricing"]);
  });

  it("stay at confirming, with the pack closed, until the server has seen the payment confirmed", async () => {
    const server = stubPackServer({ views: [view()] });
    const stages: string[] = [];
    const rip = ripPack(wallet, PACK, (s) => stages.push(s));
    await vi.waitFor(() => expect(stages).toContain("confirming"));
    await vi.waitFor(() =>
      expect(server.calls.filter((c) => c.url.includes("/api/purchases/")).length).toBeGreaterThan(0),
    );
    expect(stages.at(-1)).toBe("confirming");
    expect(tearableStage(stages.at(-1) as never)).toBe(false);
    server.views.push(view({ chain: { seen: "confirmed", error: false } }), withCard());
    await rip;
    expect(stages).toContain("opening");
  });

  it("stay at confirming while the chain shows the payment with an error that is not final", async () => {
    const server = stubPackServer({ views: [view({ chain: { seen: "confirmed", error: true } })] });
    const stages: string[] = [];
    const rip = ripPack(wallet, PACK, (s) => stages.push(s));
    await vi.waitFor(() =>
      expect(server.calls.filter((c) => c.url.includes("/api/purchases/")).length).toBeGreaterThan(1),
    );
    expect(stages.at(-1)).toBe("confirming");
    server.views.push(view({ payment: "failed", locksWallet: false }));
    await expect(rip).rejects.toThrow("Nothing was paid. Your pack was not bought.");
  });
});

describe("which stages let the pack be torn", () => {
  it("not while the wallet is asked or the payment is unconfirmed", () => {
    expect(tearableStage("reconnecting")).toBe(false);
    expect(tearableStage("reserving")).toBe(false);
    expect(tearableStage("paying")).toBe(false);
    expect(tearableStage("confirming")).toBe(false);
  });
  it("once the payment is confirmed or the pack has opened", () => {
    expect(tearableStage("opening")).toBe(true);
    expect(tearableStage("pricing")).toBe(true);
    expect(tearableStage("delivered")).toBe(true);
  });
  it("always on the dev screen, which has no purchase", () => {
    expect(tearableStage(undefined)).toBe(true);
  });
});

it("tells a waiting buyer that the page will retry automatically", () => {
  expect(
    ripWords({ stage: "reconnecting", action: "preparing", cardReady: false, tornForMs: null }).line,
  ).toBe("Back in a moment. We’ll retry automatically.");
});
