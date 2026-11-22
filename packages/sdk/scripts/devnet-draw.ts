// Draws against a deposited Card on devnet with the SDK: requests a Quote that names the Card's Custody, builds the
// Draw transaction on a lookup table and sends it. Key files hold a 64-byte secret key as a JSON array.
//   PLAYER_KEY=player.json ATTESTOR_KEY=attestor.json CARD=<address> PRINCIPAL_USDC=20 pnpm --filter @card-margin/sdk devnet-draw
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
  type CollectorCryptQuote,
  findCardMarginPda,
  findPoolTokenAddress,
  getCreateLookupTableInstructions,
  getDrawInstructions,
  getLookupTableAddresses,
  transactionSize,
} from "../src";

const API = "https://dev-gacha.collectorcrypt.com";
const RPC = process.env.RPC ?? "https://api.devnet.solana.com";
const USDC_MINT = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
const LANE_TREASURY = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
const RENT_VAULT = address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk");

const rpc = createSolanaRpc(RPC);

async function signerFrom(path: string): Promise<TransactionSigner> {
  return createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(readFileSync(path, "utf8"))));
}

async function sendAndConfirm(
  signed: Awaited<ReturnType<typeof buildSignedTransaction>>,
): Promise<Signature> {
  const wire = getBase64EncodedWireTransaction(signed);
  const signature = await rpc
    .sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" })
    .send();
  for (let i = 0; i < 60; i++) {
    const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
    if (status?.err)
      throw new Error(
        `transaction failed: ${JSON.stringify(status.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
      );
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized")
      return signature;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`not confirmed: ${signature}`);
}

async function blockhash() {
  return (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
}

async function send(
  player: TransactionSigner,
  instructions: Instruction[],
  lookupTables?: Record<Address, Address[]>,
) {
  const signed = await buildSignedTransaction({
    feePayer: player,
    instructions,
    blockhash: await blockhash(),
    lookupTables,
  });
  const signature = await sendAndConfirm(signed);
  const tx = await rpc
    .getTransaction(signature, { maxSupportedTransactionVersion: 0, encoding: "json" })
    .send();
  return { signature, size: transactionSize(signed), computeUnits: tx?.meta?.computeUnitsConsumed };
}

const player = await signerFrom(process.env.PLAYER_KEY ?? "");
const attestor = await signerFrom(process.env.ATTESTOR_KEY ?? "");
const card = address(process.env.CARD ?? "");
const principal = BigInt(Math.round(Number(process.env.PRINCIPAL_USDC ?? "20") * 1_000_000));
const [custody] = await findCardMarginPda("custody", card);

const available = (await (await fetch(`${API}/api/buyback/available?nft=${card}`)).json()) as {
  available: boolean;
  buybackExpiresAt: string;
};
if (!available.available) throw new Error("no buyback available for this Card");
const windowEnd = BigInt(Math.floor(Date.parse(available.buybackExpiresAt) / 1000));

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
const quote = ((await response.json()) as { quote: CollectorCryptQuote }).quote;
console.log(
  `Quote naming the Custody ${custody}: price ${quote.price}, expires ${quote.expiresAt}, window end ${available.buybackExpiresAt}`,
);

const addresses = await getLookupTableAddresses({
  usdcMint: USDC_MINT,
  ccPolicy: POLICY,
  laneTreasury: LANE_TREASURY,
  rentVault: RENT_VAULT,
  collection: COLLECTION,
});
let lookupTable = process.env.LOOKUP_TABLE as Address | undefined;
if (!lookupTable) {
  const recentSlot = (await rpc.getSlot({ commitment: "finalized" }).send()) - 1n;
  const created = await getCreateLookupTableInstructions({
    authority: player,
    payer: player,
    recentSlot,
    addresses,
  });
  const result = await send(player, created.instructions);
  lookupTable = created.lookupTable;
  console.log(`Lookup table ${lookupTable} created: ${result.signature}`);
  await new Promise((r) => setTimeout(r, 3_000));
}

const poolToken = await findPoolTokenAddress(USDC_MINT);
const [playerToken] = await (async () => {
  const { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } = await import("@solana-program/token");
  return findAssociatedTokenPda({
    owner: player.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
})();
const instructions = await getDrawInstructions({
  player,
  attestor,
  card,
  collection: COLLECTION,
  ccPolicy: POLICY,
  usdcMint: USDC_MINT,
  poolToken,
  playerToken,
  principal,
  quote,
  windowEnd,
});

const without = transactionSize(
  await buildSignedTransaction({ feePayer: player, instructions, blockhash: await blockhash() }),
);
const tables = { [lookupTable]: addresses };
const result = await send(player, instructions, tables);
console.log(`Draw: ${result.signature}`);
console.log(
  `Draw transaction: ${without} bytes without the lookup table, ${result.size} with it; ${result.computeUnits} compute units`,
);
console.log(`https://explorer.solana.com/tx/${result.signature}?cluster=devnet`);
