import { COLLECTOR_CRYPT_TREE, findCompressedCardAddress } from "@kasor/sdk";
import { getBase58Decoder } from "@solana/kit";
import { expect, it } from "vitest";
import { compressedCardOf } from "@/server/purchases/delivery";

it("reads the same Bubblegum Card as the SDK across tree nonces and PDA bumps", async () => {
  const transfer = Buffer.alloc(20);
  transfer.set([0x77, 0x28, 0x06, 0xeb, 0xea, 0xdd, 0xf8, 0x31]);
  const accounts = Array(7).fill(COLLECTOR_CRYPT_TREE);
  for (const nonce of [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 2n ** 64n - 1n]) {
    transfer.writeBigUInt64LE(nonce, 8);
    expect(compressedCardOf(accounts, getBase58Decoder().decode(transfer))).toBe(
      await findCompressedCardAddress(COLLECTOR_CRYPT_TREE, nonce),
    );
  }
});
