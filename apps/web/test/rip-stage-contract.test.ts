// Ticket 57 review: the stages the purchase reports to the rip, and the rule they carry. The pack can be torn only once the
// payment is confirmed or the pack has opened: "paying" (the wallet is asked) and "confirming" (signed and sent, not yet known
// to have landed) keep it closed; "opening", "pricing" and "delivered" open it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ripPack } from "../src/lib/flow";
import { tearableStage } from "../src/lib/rip3d/words";

let confirmed: Promise<void> = Promise.resolve();
vi.mock("../src/lib/chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/chain")>()),
  confirmSignature: () => confirmed,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  confirmed = Promise.resolve();
});

const wallet = {
  name: "test",
  address: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
  signTransaction: async (tx: Uint8Array) => tx,
} as never;
const json = (body: unknown) => new Response(JSON.stringify(body));

function stubCollectorCrypt() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/generatePack")) return json({ memo: "m", transaction: "AAAA" });
      if (url.endsWith("/submitTransaction"))
        return json({ signature: "sig", confirmationStatus: "confirmed" });
      if (url.endsWith("/openPack"))
        return json({
          nft_address: "Card1111111111111111111111111111111111111111",
          nftWon: { content: { metadata: { name: "Zoro" }, files: [{ cc_cdn: "https://x/a" }] } },
        });
      if (url.includes("/api/card-image")) return new Response(new Uint8Array([1]));
      if (url.includes("/buyback/available")) return json({ available: true, amount: 51_000_000 });
      throw new Error(`unexpected ${url}`);
    }),
  );
}

describe("the stages a purchase reports", () => {
  it("are paying, confirming once the wallet has signed, opening once the payment is confirmed, then pricing", async () => {
    stubCollectorCrypt();
    const stages: string[] = [];
    await ripPack(wallet, "pokemon_25", (s) => stages.push(s));
    expect(stages).toEqual(["paying", "confirming", "opening", "pricing"]);
  });

  it("stay at confirming, with the pack closed, until the payment is confirmed", async () => {
    stubCollectorCrypt();
    let land: () => void = () => undefined;
    confirmed = new Promise<void>((resolve) => {
      land = resolve;
    });
    const stages: string[] = [];
    const rip = ripPack(wallet, "pokemon_25", (s) => stages.push(s));
    await vi.waitFor(() => expect(stages).toContain("confirming"));
    await new Promise((r) => setTimeout(r, 20));
    expect(stages.at(-1)).toBe("confirming");
    expect(tearableStage(stages.at(-1) as never)).toBe(false);
    land();
    await rip;
    expect(stages).toContain("opening");
  });
});

describe("which stages let the pack be torn", () => {
  it("not while the wallet is asked or the payment is unconfirmed", () => {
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
