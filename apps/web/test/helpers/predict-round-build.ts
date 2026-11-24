import {
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getTransactionDecoder,
  getTransactionEncoder,
} from "@solana/kit";
import build from "../fixtures/predict-order-build-full.json";

/** A made-up round build: the real order's swap alone, as the docs describe a Forecast order, with the context of a round. */
export function mutateRoundBuild() {
  const tx = getTransactionDecoder().decode(Buffer.from(build.transaction, "base64"));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes) as {
    instructions: unknown[];
    header: { numSignerAccounts: number; numReadonlySignerAccounts: number };
  };
  msg.instructions.splice(4, 1);
  msg.instructions.splice(2, 1);
  msg.header.numSignerAccounts = 1;
  msg.header.numReadonlySignerAccounts = 0;
  const sigs = { ...tx.signatures } as Record<string, Uint8Array | null>;
  delete sigs.AJooF3xRkSx1PUC5Y9dNZHy9LMHcx5xKhPxj4iW4jepf;
  const out = getTransactionEncoder().encode({
    messageBytes: getCompiledTransactionMessageEncoder().encode(msg as never),
    signatures: sigs,
  } as never);
  return {
    transaction: Buffer.from(out).toString("base64"),
    txMeta: build.txMeta,
    requiredSigners: build.requiredSigners,
    execution: {
      endpoint: "/api/v1/execute",
      context: { type: "bisonfi_swap", ownerPubkey: build.requiredSigners[0] },
    },
  };
}
