//   ADMIN_KEY=walletA.json SERVER=<the server's address> [CONFIRM=send] pnpm --filter @kasor/sdk devnet-split-config
//   ADMIN_KEY=walletA.json DECIDE_SECS=3600 [CONFIRM=send] pnpm --filter @kasor/sdk devnet-split-config
//   ADMIN_KEY=walletA.json MAX_POT_USDC=5000 IN_FLIGHT_CAP_USDC=10000 [CONFIRM=send] pnpm --filter @kasor/sdk devnet-split-config
//   ADMIN_KEY=walletA.json SERVER=<the new server's address> [CONFIRM=send] pnpm --filter @kasor/sdk devnet-split-config
//   ADMIN_KEY=walletA.json PAUSED=yes|no [CONFIRM=send] pnpm --filter @kasor/sdk devnet-split-config
// SERVER hands Pack Splits to another server. A live Split answers only to the server it was opened with, so pause first,
// let the old server finish what is live, hand over, and unpause once the new server runs. It refuses in any other order.
// The reimbursement pool backs every pot in flight: fund it to the in-flight cap first (apps/web/scripts/fund-split-pool-devnet.ts).
import { address, getBase58Decoder } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  fetchConfig,
  fetchMaybeSplitConfig,
  findConfigPda,
  findReimburseAuthorityPda,
  findSplitConfigPda,
  getInitSplitConfigInstructionAsync,
  getSetSplitConfigInstructionAsync,
  KASOR_PROGRAM_ADDRESS,
  PACK_SPLIT_DISCRIMINATOR,
} from "../src";
import { LANE_TREASURY, rpc, send, signerFrom, USDC_MINT } from "./devnet";

const CC_PACK_SIGNER = address("A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv");
const USDC = 1_000_000n;
const json = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));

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
if (existing.exists) {
  const c = existing.data;
  console.log(
    json({ decideSecs: c.decideSecs, maxPot: c.maxPot, inFlightCap: c.inFlightCap, revision: c.revision }),
  );
  const decide = process.env.DECIDE_SECS;
  const maxPot = process.env.MAX_POT_USDC;
  const inFlightCap = process.env.IN_FLIGHT_CAP_USDC;
  const server = process.env.SERVER ? address(process.env.SERVER) : c.server;
  const pause = process.env.PAUSED;
  if (pause && pause !== "yes" && pause !== "no") throw new Error("PAUSED is yes or no");
  const live = await rpc
    .getProgramAccounts(KASOR_PROGRAM_ADDRESS, {
      encoding: "base64",
      filters: [
        {
          memcmp: {
            offset: 0n,
            encoding: "base58",
            bytes: getBase58Decoder().decode(PACK_SPLIT_DISCRIMINATOR) as never,
          },
        },
      ],
    })
    .send();
  console.log(
    json({
      paused: c.paused,
      server: c.server,
      serverNext: server,
      liveSplits: live.length,
      inFlight: c.inFlight,
    }),
  );
  if (server !== c.server && !c.paused)
    throw new Error("Pause first: a Split could open while the server changes");
  if (server !== c.server && (live.length > 0 || c.inFlight > 0n))
    throw new Error("A Split is live: its server must finish or refund it before another takes over");
  if ((!decide && !maxPot && !inFlightCap && !pause && server === c.server) || process.env.CONFIRM !== "send")
    process.exit(0);
  const admin = await signerFrom(process.env.ADMIN_KEY);
  if (admin.address !== config.data.admin) throw new Error("ADMIN_KEY is not the Config's admin");
  const settings = {
    server,
    ccTreasury: c.ccTreasury,
    ccFeePayer: c.ccFeePayer,
    inFlightCap: inFlightCap ? BigInt(inFlightCap) * USDC : c.inFlightCap,
    maxPot: maxPot ? BigInt(maxPot) * USDC : c.maxPot,
    joinSecs: c.joinSecs,
    buySecs: c.buySecs,
    decideSecs: decide ? BigInt(decide) : c.decideSecs,
  };
  const ix = await getSetSplitConfigInstructionAsync({
    admin,
    config: configAddress,
    settings,
    paused: pause ? pause === "yes" : c.paused,
  });
  console.log(json(await send(admin, [ix])));
  process.exit(0);
}
if (process.env.CONFIRM !== "send") process.exit(0);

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
console.log(json(await send(admin, [ix])));
