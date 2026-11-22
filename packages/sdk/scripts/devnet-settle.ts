// Settles a drawn Loan on devnet with a Quote that names the Card's Custody. The caller pays for any USDC account the
// Settle creates; the Loan's Player may Settle at any time, anyone else from the Deadline on.
//   CALLER_KEY=caller.json PLAYER=<address> CARD=<address> LOOKUP_TABLE=<address> pnpm --filter @card-margin/sdk devnet-settle
// QUOTE_FILE=quote.json with MODE=save writes a fresh Quote there and stops; with MODE=use settles with that saved Quote
// (used to show that an expired Quote is refused and a refreshed one works).
import { readFileSync, writeFileSync } from "node:fs";
import { type Address, address } from "@solana/kit";
import { getLookupTableAddresses, getSettleInstructions } from "../src";
import {
  COLLECTION,
  LANE_TREASURY,
  POLICY,
  quoteFor,
  RENT_VAULT,
  send,
  signerFrom,
  sizeOf,
  USDC_MINT,
} from "./devnet";

const caller = await signerFrom(process.env.CALLER_KEY);
const card = address(process.env.CARD ?? "");
const player = address(process.env.PLAYER ?? "");
const mode = process.env.MODE ?? "fresh";
const file = process.env.QUOTE_FILE;

if (mode === "save") {
  const quote = await quoteFor(card);
  writeFileSync(file ?? "quote.json", JSON.stringify(quote));
  console.log(`Quote saved: id ${quote.quoteId}, expires ${quote.expiresAt}`);
  process.exit(0);
}
const quote = mode === "use" ? JSON.parse(readFileSync(file ?? "quote.json", "utf8")) : await quoteFor(card);
const addresses = await getLookupTableAddresses({
  usdcMint: USDC_MINT,
  ccPolicy: POLICY,
  laneTreasury: LANE_TREASURY,
  rentVault: RENT_VAULT,
  collection: COLLECTION,
});
const lookupTable = process.env.LOOKUP_TABLE as Address | undefined;
const instructions = await getSettleInstructions({
  caller,
  player,
  card,
  collection: COLLECTION,
  ccPolicy: POLICY,
  usdcMint: USDC_MINT,
  expectedLoanNumber: BigInt(process.env.LOAN_NUMBER ?? "1"),
  playerDestination: process.env.PLAYER_DESTINATION ? address(process.env.PLAYER_DESTINATION) : undefined,
  quote,
});
const tables = lookupTable ? { [lookupTable]: addresses } : undefined;
const without = await sizeOf(caller, instructions);
try {
  const result = await send(caller, instructions, tables);
  console.log(`Settle: ${result.signature}`);
  console.log(
    `Settle transaction: ${without} bytes without the lookup table, ${result.size} with it; ${result.computeUnits} compute units`,
  );
} catch (error) {
  console.log(
    `Settle refused (nothing changed): ${error instanceof Error ? error.message.slice(0, 600) : error}`,
  );
  process.exitCode = 3;
}
