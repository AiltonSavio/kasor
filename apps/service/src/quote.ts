import { createHash } from "node:crypto";
import type { CollectorCryptQuote } from "@card-margin/sdk";
import {
  type Address,
  address,
  getAddressDecoder,
  getAddressEncoder,
  getBase64Encoder,
  getPublicKeyFromAddress,
  verifySignature,
} from "@solana/kit";

export const ED25519_PROGRAM = address("Ed25519SigVerify111111111111111111111111111");

/** The least a Quote must have left when the Attestor signs, unless `QUOTE_MIN_LIFETIME_SECS` is set. The browser waits for a fresh Quote below it plus a margin. */
export const QUOTE_MIN_LIFETIME_SECS = 60;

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
): { quote: CollectorCryptQuote & { treasury?: string; standard?: string } } | { error: string } {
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
      ...(typeof candidate.standard === "string" ? { standard: candidate.standard } : {}),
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

const POLICY_LEN = 1_932;
const POLICY_SIGNER_OFFSET = 72;

/** The Quote signer in a `cc_buyback` policy account (bytes 72 to 104), or null when the data is not the expected length. */
export function readPolicySigner(data: Uint8Array): Address | null {
  if (data.length !== POLICY_LEN) return null;
  return getAddressDecoder().decode(data, POLICY_SIGNER_OFFSET);
}

const THIS_INSTRUCTION = 0xffff;

/** The signature, public key and message of an Ed25519 verification instruction that verifies one signature in itself. */
export function ed25519Parts(
  data: Uint8Array,
): { publicKey: Uint8Array; signature: Uint8Array; message: Uint8Array } | null {
  if (data.length < 16 || data[0] !== 1) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const field = (i: number) => view.getUint16(2 + 2 * i, true);
  if (field(1) !== THIS_INSTRUCTION || field(3) !== THIS_INSTRUCTION || field(6) !== THIS_INSTRUCTION)
    return null;
  if (field(5) !== 32) return null;
  const [sigAt, pkAt, msgAt] = [field(0), field(2), field(4)];
  if (sigAt + 64 > data.length || pkAt + 32 > data.length || msgAt + 32 > data.length) return null;
  return {
    signature: data.slice(sigAt, sigAt + 64),
    publicKey: data.slice(pkAt, pkAt + 32),
    message: data.slice(msgAt, msgAt + 32),
  };
}

/** True when the Quote's signed message is the digest of this Custody, this Card and the Quote's own fields. */
export function quoteIsForCustody(
  quote: CollectorCryptQuote,
  context: { ccProgram: Address; usdcMint: Address; custody: Address; card: Address },
): boolean {
  const message = ed25519Message(new Uint8Array(getBase64Encoder().encode(quote.ed25519Instruction.data)));
  if (!message) return false;
  const digest = quoteDigest({
    ccProgram: context.ccProgram,
    seller: context.custody,
    asset: context.card,
    paymentMint: context.usdcMint,
    quote,
  });
  return Buffer.compare(Buffer.from(message), Buffer.from(digest)) === 0;
}

/**
 * Why a Quote is not good enough to settle on, or null when it is: it names this Custody and this Card, it is signed by
 * the quote signer in the policy account, it has not expired and its price is above zero. A Quote that fails any of these
 * says nothing about whether Collector Crypt will buy the Card, so the Bot never forfeits on it.
 */
export async function quoteProblem(
  quote: CollectorCryptQuote,
  context: {
    ccProgram: Address;
    usdcMint: Address;
    custody: Address;
    card: Address;
    /** The data of the `cc_buyback` policy account, or null when it could not be read. */
    policyData: Uint8Array | null;
    /** Unix seconds. */
    now: number;
  },
): Promise<string | null> {
  if (BigInt(quote.price) <= 0n) return "price-not-positive";
  if (quote.expiresAt <= context.now) return "expired";
  if (!quoteIsForCustody(quote, context)) return "not-for-this-custody";
  const signer = context.policyData ? readPolicySigner(context.policyData) : null;
  if (!signer) return "policy-unreadable";
  const parts = ed25519Parts(new Uint8Array(getBase64Encoder().encode(quote.ed25519Instruction.data)));
  if (!parts || getAddressDecoder().decode(parts.publicKey) !== signer)
    return "not-signed-by-the-policy-signer";
  try {
    const key = await getPublicKeyFromAddress(signer);
    const valid = await verifySignature(key, parts.signature as never, parts.message);
    return valid ? null : "signature-invalid";
  } catch {
    return "signature-invalid";
  }
}
