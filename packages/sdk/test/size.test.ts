import {
  address,
  generateKeyPairSigner,
  type Instruction,
  type Transaction,
  type TransactionSigner,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { buildSignedTransaction, PACKET_LIMIT, TransactionTooLargeError } from "../src";

describe("buildSignedTransaction's size check", () => {
  it("throws a TransactionTooLargeError carrying the size and the limit", async () => {
    const feePayer = await generateKeyPairSigner();
    const program = address("11111111111111111111111111111111");
    const instructions: Instruction[] = [{ programAddress: program, data: new Uint8Array(1_300) }];
    const blockhash = {
      blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never,
      lastValidBlockHeight: 0n,
    };
    const error = await buildSignedTransaction({ feePayer, instructions, blockhash }).catch((e) => e);
    expect(error).toBeInstanceOf(TransactionTooLargeError);
    expect(error.limit).toBe(PACKET_LIMIT);
    expect(error.size).toBeGreaterThan(PACKET_LIMIT);
    expect(error.message).toContain(`${error.size} bytes`);
  });

  it("measures again what a modifying signer hands back", async () => {
    const wallet = await generateKeyPairSigner();
    const program = address("11111111111111111111111111111111");
    const growing = {
      address: wallet.address,
      modifyAndSignTransactions: async (transactions: readonly Transaction[]) =>
        transactions.map((t) => ({
          ...t,
          signatures: { ...t.signatures, [wallet.address]: new Uint8Array(64) },
          messageBytes: new Uint8Array([...t.messageBytes, ...new Uint8Array(1_300)]),
        })),
    } as unknown as TransactionSigner;
    const blockhash = {
      blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never,
      lastValidBlockHeight: 0n,
    };
    const instructions: Instruction[] = [{ programAddress: program, data: new Uint8Array(10) }];
    const error = await buildSignedTransaction({ feePayer: growing, instructions, blockhash }).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(TransactionTooLargeError);
    expect(error.size).toBeGreaterThan(PACKET_LIMIT);
    await expect(
      buildSignedTransaction({ feePayer: growing, instructions, blockhash, skipSizeCheck: true }),
    ).resolves.toBeDefined();
  });
});
