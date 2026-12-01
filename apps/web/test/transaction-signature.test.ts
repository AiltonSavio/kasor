// Ticket 46 review: a bet is kept pending under its transaction's signature before it is sent, read from the signed bytes.
import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  generateKeyPairSigner,
  getSignatureFromTransaction,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { transactionSignature } from "../src/lib/chain";

describe("a signed transaction's signature", () => {
  it("is the fee payer's, the one the chain names the transaction by", async () => {
    const payer = await generateKeyPairSigner();
    const signed = await signTransactionMessageWithSigners(
      pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(payer, m),
        (m) =>
          setTransactionMessageLifetimeUsingBlockhash(
            { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never, lastValidBlockHeight: 0n },
            m,
          ),
        (m) => appendTransactionMessageInstructions([], m),
      ),
    );
    const bytes = new Uint8Array(getTransactionEncoder().encode(signed));
    expect(transactionSignature(bytes)).toBe(getSignatureFromTransaction(signed));
  });
});
