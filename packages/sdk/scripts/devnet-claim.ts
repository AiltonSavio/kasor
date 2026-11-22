// Moves everything in the Player's Claim account to a USDC account the Player owns.
//   PLAYER_KEY=player.json DESTINATION=<token account> pnpm --filter @card-margin/sdk devnet-claim
import { address } from "@solana/kit";
import { getClaimToWalletInstruction } from "../src";
import { send, signerFrom, USDC_MINT } from "./devnet";

const player = await signerFrom(process.env.PLAYER_KEY);
const destination = address(process.env.DESTINATION ?? "");
const result = await send(player, [
  await getClaimToWalletInstruction({ player, destination, usdcMint: USDC_MINT }),
]);
console.log(`Claim: ${result.signature}`);
console.log(`Claim transaction: ${result.size} bytes; ${result.computeUnits} compute units`);
