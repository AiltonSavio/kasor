// Ticket 77, ADR 0007: the pack payment of a Pack Split carries Collector Crypt's own signed pack message (about 378 bytes)
// inside an Ed25519 verification, the pack's memo and our `pay_pack`, signed by Kasor's server and a fee payer. Before the
// program's interface is frozen, the worst case must fit Solana's 1,232-byte transaction limit.
import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { payPackTransaction } from "../src/server/packSplit/payPack";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/pack-tx-e1.json", import.meta.url), "utf8")) as {
  packs: { memo: string; transaction: string }[];
};
const PACKET_LIMIT = 1232;
const key = () => Keypair.generate().publicKey;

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
        recentBlockhash: new PublicKey(new Uint8Array(32).fill(7)).toBase58(),
      });
      expect(tx.serialize().length).toBeLessThanOrEqual(PACKET_LIMIT);
    }
  });
});
