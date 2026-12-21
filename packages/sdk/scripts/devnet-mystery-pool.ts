// Creates the Mystery pool on devnet and tops it up with test USDC from the devnet faucet.
//   pnpm --filter @kasor/sdk devnet-mystery-pool                                reads the pool; sends nothing
//   ADMIN_KEY=<upgrade authority key file> SERVER=<address> TREASURY=<address> [TARGET_USDC=750] CONFIRM=send \
//     pnpm --filter @kasor/sdk devnet-mystery-pool
// On an existing pool, SERVER=<address> and LARGEST_USDC=<price> change that setting alone, and test USDC is added only
// when TARGET_USDC is given. A new pool starts at 500 and is filled to 750.
import { AccountRole, address, fetchEncodedAccount, type Instruction } from "@solana/kit";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import {
  decodeMysteryPool,
  findMysteryPoolAddress,
  findMysteryPoolUsdcAddress,
  findProgramDataAddress,
  getFundMysteryPoolInstruction,
  getInitMysteryPoolInstruction,
  getSetMysteryPoolInstruction,
  KASOR_ROOMS_PROGRAM_ADDRESS,
} from "../src";
import { COLLECTION, LANE_TREASURY, rpc, send, signerFrom, USDC_MINT } from "./devnet";
import { changedPoolSettings } from "./poolSettings";

const FAUCET = address("4sN8PnN2ki2W4TFXAfzR645FWs8nimmsYeNtxM8RBK6A");
const VAULT_SIGNER = address("A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv");
const UNIT = 1_000_000n;
const LARGEST_PRICE = BigInt(process.env.LARGEST_USDC ?? "500") * UNIT;
const json = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
const link = (signature: string) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;

const pool = await findMysteryPoolAddress();
const poolUsdc = await findMysteryPoolUsdcAddress();
const balanceOf = async (token: typeof pool) => {
  const account = await fetchEncodedAccount(rpc, token);
  return account.exists
    ? new DataView(account.data.buffer, account.data.byteOffset).getBigUint64(64, true)
    : 0n;
};
const read = async () => {
  const account = await fetchEncodedAccount(rpc, pool);
  const state = account.exists ? decodeMysteryPool(account.data) : undefined;
  console.log(json({ pool, poolUsdc, exists: account.exists, usdc: await balanceOf(poolUsdc), state }));
  return state;
};

let state = await read();
if (process.env.CONFIRM !== "send") process.exit(0);
const admin = await signerFrom(process.env.ADMIN_KEY);
if (!state) {
  const { SERVER, TREASURY } = process.env;
  if (!SERVER || !TREASURY)
    throw new Error("SERVER and TREASURY must name the server's and the Treasury's wallet");
  const created = await send(admin, [
    getInitMysteryPoolInstruction({
      admin,
      programData: await findProgramDataAddress(KASOR_ROOMS_PROGRAM_ADDRESS),
      pool,
      poolUsdc,
      settings: {
        parties: {
          server: address(SERVER),
          usdcMint: USDC_MINT,
          vaultSigner: VAULT_SIGNER,
          vaultTreasury: LANE_TREASURY,
          collection: COLLECTION,
          treasury: address(TREASURY),
        },
        largestPrice: LARGEST_PRICE,
        paused: false,
      },
    }),
  ]);
  console.log(`created: ${link(created.signature)}`);
}

const settings = state && changedPoolSettings(state.settings, process.env);
if (state && settings) {
  const changed = await send(admin, [
    getSetMysteryPoolInstruction({ admin, pool, settings, newAdmin: state.admin }),
  ]);
  console.log(`changed: ${link(changed.signature)}`);
}

const target = BigInt(process.env.TARGET_USDC ?? (state ? "0" : "750")) * UNIT;
const held = await balanceOf(poolUsdc);
if (held < target) {
  const [adminUsdc] = await findAssociatedTokenPda({
    owner: admin.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
  const need = target - held;
  const have = await balanceOf(adminUsdc);
  const instructions: Instruction[] = [];
  if (have < need) {
    // The faucet's `airdrop(bump, amount)`: its mint PDA `["faucet-mint"]` is the devnet USDC mint, bump 255.
    const data = new Uint8Array(17);
    data.set([113, 173, 36, 238, 38, 152, 22, 117, 255]);
    new DataView(data.buffer).setBigUint64(9, need - have, true);
    const readonly = (key: string) => ({ address: address(key), role: AccountRole.READONLY });
    instructions.push({
      programAddress: FAUCET,
      data,
      accounts: [
        { address: USDC_MINT, role: AccountRole.WRITABLE },
        { address: adminUsdc, role: AccountRole.WRITABLE },
        { address: admin.address, role: AccountRole.WRITABLE_SIGNER, signer: admin } as never,
        readonly(admin.address),
        readonly("11111111111111111111111111111111"),
        readonly(TOKEN_PROGRAM_ADDRESS),
        readonly(ASSOCIATED_TOKEN_PROGRAM_ADDRESS),
        readonly("SysvarRent111111111111111111111111111111111"),
      ],
    });
  }
  instructions.push(
    getFundMysteryPoolInstruction({
      funder: admin,
      funderUsdc: adminUsdc,
      pool,
      poolUsdc,
      usdcMint: USDC_MINT,
      amount: need,
    }),
  );
  const funded = await send(admin, instructions);
  console.log(`funded ${Number(need) / 1e6} USDC: ${link(funded.signature)}`);
}
state = await read();
