import { describe, expect, it } from "vitest";
import {
  CcError,
  parseAvailable,
  parseBuyback,
  parseCustodyQuote,
  parseGeneratePack,
  parseMachines,
  parseOpenPack,
  parseSubmit,
} from "../src/lib/cc";
import quoteFixture from "./fixtures/cc-quote-custody.json";
import rip from "./fixtures/rip-onepiece_50.json";

describe("parseOpenPack (real devnet response, 2026-11-22)", () => {
  const result = parseOpenPack(200, rip.open);
  it("returns the Card with its name, image and address", () => {
    if (!result.opened) throw new Error("expected an opened pack");
    expect(result.card.address).toBe("HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V");
    expect(result.card.name).toBe("2024 #013 Portgas D. Ace PSA 9 J");
    expect(result.card.imageUrl).toBe(
      "https://dq63y5568o1bp.cloudfront.net/kCmDgMM37Sy2GvEgwZUB-xTKigGw9B7CK0raY6E9jpc",
    );
    expect(result.card.insuredValue).toBe(35);
    expect(result.card.rarity).toBe("Common");
  });
  it("treats WAITING_FOR_WEBHOOK as not opened yet", () => {
    expect(parseOpenPack(200, { code: "WAITING_FOR_WEBHOOK" })).toEqual({ opened: false });
  });
  it("falls back to links.image when the CDN copy is missing", () => {
    const stripped = structuredClone(rip.open) as typeof rip.open & {
      nftWon: { content: { files: unknown[] } };
    };
    stripped.nftWon.content.files = [];
    const r = parseOpenPack(200, stripped);
    expect(r.opened && r.card.imageUrl).toBe("https://nft-dev.collectorcrypt.com/front/2026090151C5275666");
  });
  it("refuses a body with no Card", () => {
    expect(() => parseOpenPack(200, { success: true })).toThrow(CcError);
  });
});

describe("parseAvailable (real response)", () => {
  it("reads the Buyback Price in USDC base units and the end of the Buyback Window", () => {
    const r = parseAvailable(200, rip.available);
    expect(r).toEqual({
      available: true,
      price: 29_750_000n,
      expiresAt: new Date("2026-12-22T11:18:25.462Z"),
    });
  });
  it("reports a Card with no buyback", () => {
    expect(parseAvailable(200, { available: false })).toEqual({ available: false });
  });
});

describe("parseGeneratePack", () => {
  it("returns the memo and the transaction", () => {
    expect(parseGeneratePack(200, { memo: "cc-1", transaction: "AAAA" })).toEqual({
      memo: "cc-1",
      transaction: "AAAA",
    });
  });
  it("names an empty machine plainly (real 500 body)", () => {
    try {
      parseGeneratePack(500, { error: "Internal server error", details: "Machine is empty" });
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(CcError);
      expect((e as CcError).message).toBe("Machine is empty");
      expect((e as CcError).machineEmpty).toBe(true);
    }
  });
});

describe("parseSubmit", () => {
  it("returns the signature once confirmed", () => {
    expect(parseSubmit(200, { success: true, signature: "sig", confirmationStatus: "finalized" })).toEqual({
      signature: "sig",
      confirmationStatus: "finalized",
    });
  });
  it("refuses a transaction that was only sent", () => {
    expect(() =>
      parseSubmit(200, { success: true, signature: "sig", confirmationStatus: "submitted" }),
    ).toThrow(/did not confirm/);
  });
});

describe("parseBuyback", () => {
  it("returns the transaction to sign and the amount refunded", () => {
    expect(
      parseBuyback(200, { success: true, serializedTransaction: "AAAA", refundAmount: 29750000, memo: "m" }),
    ).toEqual({
      transaction: "AAAA",
      refund: 29_750_000n,
    });
  });
  it("carries the NOT_OWNER code", () => {
    try {
      parseBuyback(403, { error: "This wallet does not hold the card", code: "NOT_OWNER" });
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as CcError).code).toBe("NOT_OWNER");
    }
  });
});

describe("parseMachines", () => {
  it("lists price and buyback share, and skips entries without a code or price", () => {
    const machines = parseMachines({
      machines: [
        { code: "onepiece_50", name: "One Piece", price: 50, instantBuyback: 85, stock: { common: 3 } },
        { code: "pokemon_25", name: "Pokemon", price: 25, instantBuyback: 85 },
        { name: "no code" },
      ],
    });
    expect(machines).toEqual([
      { code: "onepiece_50", name: "One Piece", price: 50, instantBuyback: 85 },
      { code: "pokemon_25", name: "Pokemon", price: 25, instantBuyback: 85 },
    ]);
  });
});

describe("parseCustodyQuote (real Quote naming a Custody, ticket 05)", () => {
  it("returns the signed offer with its price, expiry and Ed25519 instruction", () => {
    const quote = parseCustodyQuote(200, quoteFixture.response);
    expect(quote.price).toBe("29750000");
    expect(quote.expiresAt).toBe(1795352128);
    expect(quote.destinationOwner).toBe("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
    expect(quote.ed25519Instruction.programId).toBe("Ed25519SigVerify111111111111111111111111111");
  });
  it("refuses a response with no quote", () => {
    expect(() => parseCustodyQuote(200, { success: true })).toThrow(CcError);
  });
});
