// Draws against a deposited Card on devnet with the SDK: requests a Quote that names the Card's Custody, builds the
// Draw transaction on a lookup table (created unless LOOKUP_TABLE is set) and sends it.
//   PLAYER_KEY=player.json ATTESTOR_KEY=attestor.json CARD=<address> PRINCIPAL_USDC=20 LOAN_NUMBER=1 \
//   TERMS_VERSION=3 MAX_FEE=<base units> MIN_DEADLINE=<unix seconds> pnpm --filter @card-margin/sdk devnet-draw
// The principal, the Loan number and the three terms the Player signs are inputs, never defaults, and are printed
// before anything is signed.
import { type Address, address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  findPoolTokenAddress,
  getCreateLookupTableInstructions,
  getDrawInstructions,
  getLookupTableAddresses,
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
function required(name: string): bigint {
  const value = process.env[name];
  if (value === undefined || !/^-?\d+$/.test(value)) {
    throw new Error(`${name} is required: an integer, the term the Player is signing`);
  }
  return BigInt(value);
}
const principalText = process.env.PRINCIPAL_USDC;
if (!principalText || !/^\d+(\.\d{1,6})?$/.test(principalText)) {
  throw new Error("PRINCIPAL_USDC is required: USDC with up to 6 decimals");
}
const [whole, fraction = ""] = principalText.split(".");
const principal = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
const loanNumber = required("LOAN_NUMBER");
const termsVersion = Number(required("TERMS_VERSION"));
const maxFee = required("MAX_FEE");
const minDeadline = required("MIN_DEADLINE");
console.log(
  `Terms to be signed: Loan number ${loanNumber}, version ${termsVersion}, fee at most ${maxFee} base units, Deadline at least ${minDeadline} (${new Date(Number(minDeadline) * 1000).toISOString()}), principal ${principal}`,
);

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
  expectedLoanNumber: loanNumber,
  termsVersion,
  minDeadline,
  maxFee,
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
