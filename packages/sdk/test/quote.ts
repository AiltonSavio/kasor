import { createHash } from "node:crypto";
import {
  type Address,
  address,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase64Decoder,
  getProgramDerivedAddress,
  signBytes,
} from "@solana/kit";
import type { CollectorCryptSettleQuote } from "../src";
import { CC_PROGRAM, fixtureAccount, USDC_MINT } from "./litesvm";

const encode = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer);

/** A Quote in the shape of Collector Crypt's response, signed with a test key standing in for its signer. */
export async function testQuote(
  signer: CryptoKeyPair,
  seller: Address,
  asset: Address,
  price: bigint,
  expiresAt: bigint,
  quoteId = 4242n,
  memoLength?: number,
  /** Mainnet's allow-listed destination and treasury, for the tests on mainnet's `cc_buyback`. */
  mainnet?: { destinationOwner: Address; treasury: Address },
): Promise<CollectorCryptSettleQuote> {
  const destinationOwner =
    mainnet?.destinationOwner ?? address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
  const base = `sdk-test-${quoteId}:buyback`;
  const memo = memoLength === undefined ? base : base.padEnd(memoLength, "x");
  const digest = createHash("sha256")
    .update("cc-buyback-quote-v2")
    .update(encode(CC_PROGRAM))
    .update(encode(seller))
    .update(encode(asset))
    .update(encode(destinationOwner))
    .update(encode(USDC_MINT))
    .update(u64(price))
    .update(u64(expiresAt))
    .update(u64(quoteId))
    .update(memo)
    .digest();
  const signature = await signBytes(signer.privateKey, digest);
  const [quoteMarker] = await getProgramDerivedAddress({
    programAddress: CC_PROGRAM,
    seeds: ["quote", digest],
  });
  const data = new Uint8Array(144);
  data.set([1, 0], 0);
  new DataView(data.buffer).setUint16(2, 48, true);
  new DataView(data.buffer).setUint16(4, 0xffff, true);
  new DataView(data.buffer).setUint16(6, 16, true);
  new DataView(data.buffer).setUint16(8, 0xffff, true);
  new DataView(data.buffer).setUint16(10, 112, true);
  new DataView(data.buffer).setUint16(12, 32, true);
  new DataView(data.buffer).setUint16(14, 0xffff, true);
  data.set(encode(await getAddressFromPublicKey(signer.publicKey)), 16);
  data.set(signature, 48);
  data.set(digest, 112);
  return {
    price: price.toString(),
    expiresAt: Number(expiresAt),
    quoteId: quoteId.toString(),
    destinationOwner,
    memo,
    treasury: mainnet?.treasury ?? fixtureAccount("lane_treasury").address,
    rentVault: fixtureAccount("rent_vault").address,
    quoteMarker,
    ed25519Instruction: {
      programId: "Ed25519SigVerify111111111111111111111111111",
      data: getBase64Decoder().decode(data),
    },
  };
}
