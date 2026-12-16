// Ticket 77, ADR 0007: the pack payment of a Pack Split carries Collector Crypt's own signed pack message (about 378 bytes)
// inside an Ed25519 verification, the pack's memo and our `pay_pack`, signed by Kasor's server and a fee payer. Before the
// program's interface is frozen, the worst case must fit Solana's 1,232-byte transaction limit.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { blockhash, getAddressDecoder, getTransactionEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { payPackTransaction } from "../src/server/packSplit/payPack";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/pack-tx-e1.json", import.meta.url), "utf8")) as {
  packs: { memo: string; transaction: string }[];
};
const PACKET_LIMIT = 1232;
const key = () => getAddressDecoder().decode(randomBytes(32));

describe("a Pack Split's pack payment", () => {
  it("fits one Solana transaction, with Collector Crypt's signed message, the memo, the server and a separate fee payer", () => {
    for (const pack of fixture.packs) {
      const tx = payPackTransaction({
        ccTransaction: Buffer.from(pack.transaction, "base64"),
        memo: `${pack.memo}:open`,
        program: key(),
        server: key(),
        feePayer: key(),
        accounts: {
          config: key(),
          splitConfig: key(),
          split: key(),
          escrow: key(),
          reserve: key(),
          reimburseAuthority: key(),
          reimbursePool: key(),
          ccTreasury: key(),
          usdcMint: key(),
        },
        expiry: 1_796_100_000,
        lookupTable: key(),
        recentBlockhash: blockhash(getAddressDecoder().decode(new Uint8Array(32).fill(7))),
      });
      expect(getTransactionEncoder().encode(tx).length).toBeLessThanOrEqual(PACKET_LIMIT);
    }
  });
});
