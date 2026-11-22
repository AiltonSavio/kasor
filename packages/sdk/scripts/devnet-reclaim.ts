// Reclaims a Card from a drawn Loan on devnet: the Player's USDC account pays principal plus fee into the Pool.
//   PLAYER_KEY=player.json CARD=<address> pnpm --filter @card-margin/sdk devnet-reclaim
import { address } from "@solana/kit";
import { getReclaimWithDebtInstruction } from "../src";
import { COLLECTION, send, signerFrom, USDC_MINT } from "./devnet";

const player = await signerFrom(process.env.PLAYER_KEY);
const card = address(process.env.CARD ?? "");
const instruction = await getReclaimWithDebtInstruction({
  player,
  card,
  collection: COLLECTION,
  usdcMint: USDC_MINT,
  expectedLoanNumber: BigInt(process.env.LOAN_NUMBER ?? "1"),
});
const result = await send(player, [instruction]);
console.log(`Reclaim: ${result.signature}`);
console.log(`Reclaim transaction: ${result.size} bytes; ${result.computeUnits} compute units`);
