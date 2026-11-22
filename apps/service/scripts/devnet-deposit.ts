// Deposits a Card the Player holds: `PLAYER_KEY=player.json CARD=<address> pnpm devnet-deposit`.
import { buildSignedTransaction, getDepositCardInstructionAsync } from "@card-margin/sdk";
import { address, getBase64EncodedWireTransaction } from "@solana/kit";
import { cardFromEnv, rpc, signerFrom } from "./devnet";

const COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
const player = await signerFrom(process.env.PLAYER_KEY);
const card = cardFromEnv();
const instruction = await getDepositCardInstructionAsync({ player, card, collection: COLLECTION });
const blockhash = (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
const signed = await buildSignedTransaction({ feePayer: player, instructions: [instruction], blockhash });
const signature = await rpc
  .sendTransaction(getBase64EncodedWireTransaction(signed), {
    encoding: "base64",
    preflightCommitment: "confirmed",
  })
  .send();
console.log(`deposit_card: ${signature}`);
