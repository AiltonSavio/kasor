// Shared by the devnet scripts: RPC, keys, sending a transaction, and asking Collector Crypt for a Quote.
import { readFileSync } from "node:fs";
import {
  type Address,
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  getBase64EncodedWireTransaction,
  type Instruction,
  type Signature,
  type TransactionSigner,
} from "@solana/kit";
import {
  buildSignedTransaction,
  CARD_MARGIN_PROGRAM_ADDRESS,
  type CollectorCryptSettleQuote,
  findCardMarginPda,
  transactionSize,
} from "../src";

export const API = "https://dev-gacha.collectorcrypt.com";
export const RPC = process.env.RPC ?? "https://api.devnet.solana.com";
export const USDC_MINT = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
export const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
export const COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
export const LANE_TREASURY = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
export const RENT_VAULT = address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk");

export const rpc = createSolanaRpc(RPC);

/** A key file holds a 64-byte secret key as a JSON array. */
export async function signerFrom(path: string | undefined): Promise<TransactionSigner> {
  if (!path) throw new Error("a key file path is missing");
  return createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(readFileSync(path, "utf8"))));
}

export async function blockhash() {
  return (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
}

const json = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));

async function confirm(signature: Signature) {
  for (let i = 0; i < 60; i++) {
    const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
    if (status?.err) throw new Error(`transaction failed: ${json(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`not confirmed: ${signature}`);
}

export async function send(
  feePayer: TransactionSigner,
  instructions: Instruction[],
  lookupTables?: Record<Address, Address[]>,
) {
  const signed = await buildSignedTransaction({
    feePayer,
    instructions,
    blockhash: await blockhash(),
    lookupTables,
  });
  const signature = await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  await confirm(signature);
  const tx = await rpc
    .getTransaction(signature, { maxSupportedTransactionVersion: 0, encoding: "json" })
    .send();
  return { signature, size: transactionSize(signed), computeUnits: tx?.meta?.computeUnitsConsumed };
}

export async function sizeOf(
  feePayer: TransactionSigner,
  instructions: Instruction[],
  lookupTables?: Record<Address, Address[]>,
) {
  return transactionSize(
    await buildSignedTransaction({ feePayer, instructions, blockhash: await blockhash(), lookupTables }),
  );
}

/** The Buyback Window's end for a Card, as unix seconds. */
export async function windowEnd(card: Address): Promise<bigint> {
  const available = (await (await fetch(`${API}/api/buyback/available?nft=${card}`)).json()) as {
    available: boolean;
    buybackExpiresAt: string;
  };
  if (!available.available) throw new Error("no buyback available for this Card");
  return BigInt(Math.floor(Date.parse(available.buybackExpiresAt) / 1000));
}

/** A fresh Quote naming the Card's Custody as the seller. */
export async function quoteFor(card: Address): Promise<CollectorCryptSettleQuote> {
  const [custody] = await findCardMarginPda("custody", card);
  const response = await fetch(`${API}/api/buyback`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      playerAddress: custody,
      nftAddress: card,
      sellerProgram: CARD_MARGIN_PROGRAM_ADDRESS,
    }),
  });
  if (!response.ok) throw new Error(`quote refused: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { quote: CollectorCryptSettleQuote }).quote;
}
