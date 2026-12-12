import { getBase58Decoder } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/chain")>()),
  confirmSignature: async () => undefined,
}));

import { sellCard } from "../src/lib/flow";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe("a checkout window hears of its sale as soon as it is signed", () => {
  it("does not broadcast if saving the signature fails, even after the wallet signs", async () => {
    const bytes = new Uint8Array([1, ...new Array(64).fill(7), 0, 1, 2]);
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requests.push(url);
      return url.endsWith("/buyback")
        ? json({ serializedTransaction: Buffer.from(bytes).toString("base64"), refundAmount: 13_000_000 })
        : json({ signature: "sent", confirmationStatus: "confirmed" });
    });
    const wallet = { name: "test", address: "Ana", signTransaction: async (tx: Uint8Array) => tx } as never;
    await expect(
      sellCard(wallet, "Card", 13_000_000n, async () => {
        await Promise.resolve();
        throw new Error("Signature not saved");
      }),
    ).rejects.toThrow("Signature not saved");
    expect(requests).toHaveLength(1);
  });

  it("is told the sale's signature before the sale is sent", async () => {
    const bytes = new Uint8Array([1, ...new Array(64).fill(7), 0, 1, 2]);
    const order: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/buyback"))
          return json({
            serializedTransaction: Buffer.from(bytes).toString("base64"),
            refundAmount: 13_000_000,
          });
        order.push("sent");
        return json({ signature: "sig", confirmationStatus: "confirmed" });
      }),
    );
    const wallet = { name: "test", address: "Ana", signTransaction: async (tx: Uint8Array) => tx } as never;
    await sellCard(wallet, "Card", undefined, (signature) => {
      order.push(`signed ${signature}`);
    });
    expect(order).toEqual([`signed ${getBase58Decoder().decode(new Uint8Array(64).fill(7))}`, "sent"]);
  });
});
