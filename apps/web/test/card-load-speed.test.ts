import { address } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ripPack } from "../src/lib/flow";
import { type CardInfoReaders, readCardInfo } from "../src/lib/useYours";
import { CARD, stubPackServer, withCard } from "./support/packServer";

vi.mock("../src/lib/chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/chain")>()),
  confirmSignature: async () => undefined,
}));

afterEach(() => vi.unstubAllGlobals());

const wallet = {
  name: "test",
  address: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
  signTransaction: async (tx: Uint8Array) => tx,
} as never;

describe("the Card's image is fetched while the Buyback Price is still being priced", () => {
  it("asks our image route as soon as the pack has opened, before the price answers", async () => {
    const IMAGE = "https://dq63y5568o1bp.cloudfront.net/abc";
    let releasePrice: (r: Response) => void = () => undefined;
    const price = new Promise<Response>((resolve) => {
      releasePrice = resolve;
    });
    const server = stubPackServer({ views: [withCard(IMAGE)], price: () => price });
    const urls = () => server.calls.map((c) => c.url);
    const known: string[] = [];
    const rip = ripPack(
      wallet,
      { code: "pokemon_25", price: 25 },
      () => undefined,
      (card) => known.push(card.address),
    );
    await vi.waitFor(() => expect(urls().some((u) => u.includes("/buyback/available"))).toBe(true));
    expect(urls().some((u) => u.includes(`/api/card-image?url=${encodeURIComponent(IMAGE)}`))).toBe(true);
    // The Card is handed on while its price is still awaited, so its facts and its screen load during that wait, not after it.
    expect(known).toEqual([CARD]);
    releasePrice(new Response(JSON.stringify({ available: true, amount: 51_000_000 })));
    // The Reveal names the machine that was ripped (phone test 2026-11-26, defect 4: its ranges are that machine's own).
    expect((await rip).packType).toBe("pokemon_25");
  });
});

describe("reading a pNFT Card does not wait for one read before starting the next", () => {
  it("starts the holder lookup together with the Metadata read, not after the image", async () => {
    const mint = address("4RqQNcts2EJEgi2CmgTTqW4xKCZSNC6YSrLHX2dm5LKJ");
    const started: string[] = [];
    let releaseMetadata: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseMetadata = resolve;
    });
    const readers: CardInfoReaders = {
      account: async () => {
        started.push("account");
        return { owner: address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"), data: new Uint8Array(0) };
      },
      metadata: async () => {
        started.push("metadata");
        await gate;
        return null;
      },
      holder: async () => {
        started.push("holder");
        return undefined;
      },
      image: async () => undefined,
    };
    const read = readCardInfo(mint, readers);
    await vi.waitFor(() => expect(started).toContain("metadata"));
    expect(started).toContain("holder");
    releaseMetadata();
    await read;
  });
});
