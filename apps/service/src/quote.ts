import { createHash } from "node:crypto";
import type { CollectorCryptQuote } from "@card-margin/sdk";
import { type Address, address, getAddressEncoder, getBase64Encoder } from "@solana/kit";

export const ED25519_PROGRAM = address("Ed25519SigVerify111111111111111111111111111");

const DIGITS = /^\d{1,20}$/;
const MESSAGE_PREFIX = Buffer.from("cc-buyback-quote-v2");

const u64 = (value: bigint) => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(value);
  return out;
};
const i64 = (value: bigint) => {
  const out = Buffer.alloc(8);
  out.writeBigInt64LE(value);
  return out;
};

/** The 32 bytes Collector Crypt signs for a Quote; the same hash the program rebuilds at Draw. */
export function quoteDigest(input: {
  ccProgram: Address;
  seller: Address;
  asset: Address;
  paymentMint: Address;
  quote: Pick<CollectorCryptQuote, "price" | "expiresAt" | "quoteId" | "destinationOwner" | "memo">;
}): Uint8Array {
  const encode = (a: Address) => Buffer.from(getAddressEncoder().encode(a));
  const { quote } = input;
  return createHash("sha256")
    .update(
      Buffer.concat([
        MESSAGE_PREFIX,
        encode(input.ccProgram),
        encode(input.seller),
        encode(input.asset),
        encode(address(quote.destinationOwner)),
        encode(input.paymentMint),
        u64(BigInt(quote.price)),
        i64(BigInt(quote.expiresAt)),
        u64(BigInt(quote.quoteId)),
        Buffer.from(quote.memo),
      ]),
    )
    .digest();
}

/** The 32-byte message of an Ed25519 verification instruction that verifies one signature; null for any other shape. */
export function ed25519Message(data: Uint8Array): Uint8Array | null {
  if (data.length < 16 || data[0] !== 1) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const offset = view.getUint16(10, true);
  const size = view.getUint16(12, true);
  if (size !== 32 || offset + size > data.length) return null;
  return data.slice(offset, offset + size);
}

/**
 * Reads the `quote` object of a Collector Crypt response (or the whole response) into the fields a Draw needs.
 * Returns what is wrong when it cannot.
 */
export function parseQuote(
  raw: unknown,
): { quote: CollectorCryptQuote & { treasury?: string } } | { error: string } {
  let candidate = raw as Record<string, unknown> | null;
  if (candidate && typeof candidate === "object" && "quote" in candidate && !("price" in candidate)) {
    candidate = candidate.quote as Record<string, unknown> | null;
  }
  if (!candidate || typeof candidate !== "object") return { error: "the Quote is missing" };
  const text = (key: string) => (typeof candidate[key] === "string" ? (candidate[key] as string) : null);
  const price = text("price");
  const quoteId = text("quoteId");
  const memo = text("memo");
  if (!price || !DIGITS.test(price)) return { error: "the Quote's price is not a whole number string" };
  if (!quoteId || !DIGITS.test(quoteId)) return { error: "the Quote's quoteId is not a whole number string" };
  if (memo === null) return { error: "the Quote's memo is missing" };
  const expiresAt = candidate.expiresAt;
  if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt))
    return { error: "the Quote's expiresAt is not a unix time" };
  let destinationOwner: Address;
  try {
    destinationOwner = address(text("destinationOwner") ?? "");
  } catch {
    return { error: "the Quote's destinationOwner is not an address" };
  }
  const instruction = candidate.ed25519Instruction as { programId?: unknown; data?: unknown } | undefined;
  if (instruction?.programId !== ED25519_PROGRAM)
    return { error: "the Quote's verification is not an Ed25519 instruction" };
  if (typeof instruction.data !== "string") return { error: "the Quote's verification has no data" };
  try {
    getBase64Encoder().encode(instruction.data);
  } catch {
    return { error: "the Quote's verification data is not base64" };
  }
  return {
    quote: {
      price,
      expiresAt,
      quoteId,
      destinationOwner,
      memo,
      ed25519Instruction: { programId: ED25519_PROGRAM, data: instruction.data },
      ...(typeof candidate.treasury === "string" ? { treasury: candidate.treasury } : {}),
    },
  };
}

/** The Quote as the shared Draw check compares it: numbers as bigint, and the Ed25519 data as Collector Crypt gave it. */
export function expectedQuote(quote: CollectorCryptQuote) {
  return {
    price: BigInt(quote.price),
    expiresAt: BigInt(quote.expiresAt),
    quoteId: BigInt(quote.quoteId),
    destinationOwner: address(quote.destinationOwner),
    memo: quote.memo,
    ed25519Data: quote.ed25519Instruction.data,
  };
}
