// The Pack Split's settings on devnet (ticket 77, ADR 0007): reads the Config and the SplitConfig, then, with CONFIRM=send,
// creates the SplitConfig (and the reimbursement pool) signed by the Config's admin.
//   ADMIN_KEY=walletA.json SERVER=<the server's address> [CONFIRM=send] pnpm --filter @card-margin/sdk devnet-split-config
// Collector Crypt's devnet pack signer and treasury are the ones its devnet pack transactions name (ticket 61, E1).
import { address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  fetchConfig,
  fetchMaybeSplitConfig,
  findConfigPda,
  findReimburseAuthorityPda,
  findSplitConfigPda,
  getInitSplitConfigInstructionAsync,
} from "../src";
import { LANE_TREASURY, rpc, send, signerFrom, USDC_MINT } from "./devnet";

const CC_PACK_SIGNER = address("A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv");
const USDC = 1_000_000n;

const [configAddress] = await findConfigPda();
const config = await fetchConfig(rpc, configAddress);
const [splitConfigAddress] = await findSplitConfigPda();
const existing = await fetchMaybeSplitConfig(rpc, splitConfigAddress);
const [reimburseAuthority] = await findReimburseAuthorityPda();
const [reimbursePool] = await findAssociatedTokenPda({
  owner: reimburseAuthority,
  mint: USDC_MINT,
  tokenProgram: TOKEN_PROGRAM_ADDRESS,
});
console.log(
  JSON.stringify({
    admin: config.data.admin,
    treasury: config.data.treasury,
    splitConfig: splitConfigAddress,
    splitConfigExists: existing.exists,
    reimbursePool,
  }),
);
if (existing.exists || process.env.CONFIRM !== "send") process.exit(0);

const admin = await signerFrom(process.env.ADMIN_KEY);
if (admin.address !== config.data.admin) throw new Error("ADMIN_KEY is not the Config's admin");
const server = address(process.env.SERVER ?? "");
const settings = {
  server,
  ccTreasury: LANE_TREASURY,
  ccFeePayer: CC_PACK_SIGNER,
  inFlightCap: 250n * USDC,
  maxPot: 250n * USDC,
  joinSecs: 1_800n,
  buySecs: 600n,
  decideSecs: 86_400n,
};
console.log(
  `Settings to be signed: ${JSON.stringify(settings, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
);
const ix = await getInitSplitConfigInstructionAsync({
  admin,
  config: configAddress,
  reimbursePool,
  usdcMint: USDC_MINT,
  settings,
});
console.log(JSON.stringify(await send(admin, [ix])));
