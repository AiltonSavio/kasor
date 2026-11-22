// Draws against a deposited Card on devnet with the SDK: requests a Quote that names the Card's Custody, builds the
// Draw transaction on a lookup table (created unless LOOKUP_TABLE is set) and sends it.
//   PLAYER_KEY=player.json ATTESTOR_KEY=attestor.json CARD=<address> PRINCIPAL_USDC=20 pnpm --filter @card-margin/sdk devnet-draw
import { type Address, address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  findPoolTokenAddress,
  getCreateLookupTableInstructions,
  getDrawInstructions,
  getLookupTableAddresses,
  TERMS_VERSION,
} from "../src";
import {
  COLLECTION,
  LANE_TREASURY,
  POLICY,
  quoteFor,
  RENT_VAULT,
  rpc,
  send,
  signerFrom,
  sizeOf,
  USDC_MINT,
  windowEnd,
} from "./devnet";

const player = await signerFrom(process.env.PLAYER_KEY);
const attestor = await signerFrom(process.env.ATTESTOR_KEY);
const card = address(process.env.CARD ?? "");
const principal = BigInt(Math.round(Number(process.env.PRINCIPAL_USDC ?? "20") * 1_000_000));

const quote = await quoteFor(card);
const end = await windowEnd(card);
console.log(`Quote: price ${quote.price}, expires ${quote.expiresAt}, window end ${end}`);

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

const [playerToken] = await findAssociatedTokenPda({
  owner: player.address,
  tokenProgram: TOKEN_PROGRAM_ADDRESS,
  mint: USDC_MINT,
});
const instructions = await getDrawInstructions({
  player,
  attestor,
  card,
  collection: COLLECTION,
  ccPolicy: POLICY,
  usdcMint: USDC_MINT,
  poolToken: await findPoolTokenAddress(USDC_MINT),
  playerToken,
  expectedLoanNumber: BigInt(process.env.LOAN_NUMBER ?? "1"),
  termsVersion: TERMS_VERSION,
  minDeadline: BigInt(process.env.MIN_DEADLINE ?? "0"),
  maxFee: BigInt(process.env.MAX_FEE ?? "1000000"),
  principal,
  quote,
  windowEnd: end,
});
const without = await sizeOf(player, instructions);
const result = await send(player, instructions, { [lookupTable]: addresses });
console.log(`Draw: ${result.signature}`);
console.log(
  `Draw transaction: ${without} bytes without the lookup table, ${result.size} with it; ${result.computeUnits} compute units`,
);
