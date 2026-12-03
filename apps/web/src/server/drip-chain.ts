// The funder side of the starter drip: reads the funder's key file (named in the server's environment) once, and sends
// one transaction per wallet: devnet SOL, plus devnet USDC from the faucet program the Collector Crypt docs name.
// The key is never logged or returned.
import { rpcAttemptChain, waitForAttempt } from "@kasor/sdk";
import { loadSigner } from "@kasor/service";
import { createRetryingRpc } from "@kasor/service/rpc-retry";
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  type Instruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { NETWORKS, USDC_FAUCET_PROGRAM } from "../lib/config";
import type { DripChain, DripConfig } from "./drip";

const SYSTEM = address("11111111111111111111111111111111");
const RENT = address("SysvarRent111111111111111111111111111111111");
const FAUCET = USDC_FAUCET_PROGRAM;
/** The faucet mints devnet USDC only, whatever network the build is for. */
const USDC = address(NETWORKS.devnet.usdcMint);
/** Anchor discriminator of the faucet's `airdrop`, and the bump of its `["faucet-mint"]` PDA (the devnet USDC mint). */
const AIRDROP = [113, 173, 36, 238, 38, 152, 22, 117];
const MINT_BUMP = 255;

/** The faucet's `airdrop`: mints `usdc` whole devnet USDC to `owner`'s token account, `payer` paying any account it creates. */
export async function faucetAirdrop(
  payer: { address: ReturnType<typeof address> },
  owner: ReturnType<typeof address>,
  usdc: bigint,
): Promise<Instruction> {
  const [token] = await findAssociatedTokenPda({ owner, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint: USDC });
  const data = new Uint8Array(17);
  data.set(AIRDROP, 0);
  data[8] = MINT_BUMP;
  new DataView(data.buffer).setBigUint64(9, usdc * 1_000_000n, true);
  return {
    programAddress: FAUCET,
    data,
    accounts: [
      { address: USDC, role: AccountRole.WRITABLE },
      { address: token, role: AccountRole.WRITABLE },
      { address: payer.address, role: AccountRole.WRITABLE_SIGNER, signer: payer } as never,
      { address: owner, role: AccountRole.READONLY },
      { address: SYSTEM, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
      { address: ASSOCIATED_TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
      { address: RENT, role: AccountRole.READONLY },
    ],
  };
}

export function createDripChain(options: { rpcUrl: string; funderKeyFile: string }): DripChain {
  const rpc = createRetryingRpc(options.rpcUrl);
  let signer: ReturnType<typeof loadSigner> | undefined;
  const funder = () => {
    signer ??= loadSigner(options.funderKeyFile);
    return signer.then((s) => s.signer);
  };

  return {
    async funderLamports() {
      const f = await funder();
      return (await rpc.getBalance(f.address, { commitment: "confirmed" }).send()).value;
    },
    async send(wallet: string, config: DripConfig) {
      const f = await funder();
      const player = address(wallet);

      const transferData = new Uint8Array(12);
      new DataView(transferData.buffer).setUint32(0, 2, true);
      new DataView(transferData.buffer).setBigUint64(4, config.lamports, true);
      const transfer: Instruction = {
        programAddress: SYSTEM,
        data: transferData,
        accounts: [
          { address: f.address, role: AccountRole.WRITABLE_SIGNER, signer: f } as never,
          { address: player, role: AccountRole.WRITABLE },
        ],
      };

      const airdrop = await faucetAirdrop(f, player, config.usdc);

      const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
      const message = pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(f, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
        (m) => appendTransactionMessageInstructions([transfer, airdrop], m),
      );
      const signed = await signTransactionMessageWithSigners(message);
      const signature = await rpc
        .sendTransaction(getBase64EncodedWireTransaction(signed), {
          encoding: "base64",
          preflightCommitment: "confirmed",
        })
        .send();
      const decided = await waitForAttempt(
        { signature, lastValidBlockHeight: blockhash.lastValidBlockHeight },
        rpcAttemptChain(rpc, "recent"),
        { looks: 40, everyMs: 1000, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
      );
      if (decided.outcome === "landed") return signature;
      if (decided.outcome === "not-landed") throw new Error("the drip transaction failed");
      throw new Error("the drip transaction did not confirm");
    },
  };
}
