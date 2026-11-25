// Prints the SHA-256 of a deployed upgradeable program, the way the Bot compares it (`CC_BUYBACK_PROGRAM_HASH`). Read only.
//   RPC_URL=https://api.devnet.solana.com PROGRAM=<cc_buyback program id> pnpm read-program-hash
import { address, createSolanaRpc, fetchEncodedAccount } from "@solana/kit";
import { readProgramHash } from "../src/program-hash";

const rpc = createSolanaRpc(process.env.RPC_URL ?? "https://api.devnet.solana.com");
const program = address(process.env.PROGRAM ?? "");
const hash = await readProgramHash(async (a) => {
  const account = await fetchEncodedAccount(rpc, a, { commitment: "confirmed" });
  return account.exists
    ? { address: a, owner: account.programAddress, data: new Uint8Array(account.data) }
    : null;
}, program);
console.log(JSON.stringify({ program, hash }));
