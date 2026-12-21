import { randomBytes } from "node:crypto";
import {
  blockhash,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  getTransactionEncoder,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import long from "../../../programs/kasor_rooms/tests/fixtures/pack-messages.json";
import { payPackTransaction } from "../src/server/packSplit/payPack";
import fixture from "./fixtures/pack-tx-e1.json";

const PACKET_LIMIT = 1232;
const key = () => getAddressDecoder().decode(randomBytes(32));

describe("a Pack Split's pack payment", () => {
  it("fits one Solana transaction, with Collector Crypt's signed message, the memo, the server and a separate fee payer", () => {
    for (const pack of [...fixture.packs, ...long.packs]) {
      const expected = "payMemo" in pack ? pack.payMemo : `${pack.memo}:open`;
      if ("payMemo" in pack) {
        expect(Buffer.from(pack.transaction, "base64").length - 129).toBe(451);
        expect(expected).toHaveLength(117);
      }
      const tx = payPackTransaction({
        ccTransaction: Buffer.from(pack.transaction, "base64"),
        memo: expected,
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
      const size = getTransactionEncoder().encode(tx).length;
      expect(size).toBeLessThanOrEqual(PACKET_LIMIT);
      if ("payMemo" in pack) expect(size).toBe(1224);
      const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
      if (message.version !== 0) throw Error("Expected a v0 payment");
      expect(Buffer.from(message.instructions[2].data ?? []).toString()).toBe(expected);
    }
  });
});
