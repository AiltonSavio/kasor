import { createRequire } from "node:module";
import { Wallet } from "@anchor-lang/core";
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { expect, it, vi } from "vitest";

const { OperatorProvider } = createRequire(import.meta.url)("../scripts/pm-market.cjs");

it("prints the signature before the transaction is sent, so a lost answer can be checked on chain", async () => {
  const events: string[] = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    events.push(`print ${line.split(".")[0]}`);
  });
  const key = Keypair.generate();
  const connection = {
    getLatestBlockhash: async () => ({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: 9,
    }),
    sendRawTransaction: async () => {
      events.push("send");
      return "ignored";
    },
    getSignatureStatuses: async () => ({ value: [{ confirmationStatus: "confirmed", err: null }] }),
    getBlockHeight: async () => 1,
  };
  const provider = new OperatorProvider(connection, new Wallet(key), {});
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: key.publicKey,
      toPubkey: Keypair.generate().publicKey,
      lamports: 1,
    }),
  );
  const signature = await provider.sendAndConfirm(tx);
  expect(events).toEqual([`print Transaction ${signature}`, "send"]);
});
