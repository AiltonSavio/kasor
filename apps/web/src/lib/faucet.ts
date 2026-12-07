import { ASSOCIATED_TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstruction,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { rpc } from "./chain";
import { USDC_FAUCET_PROGRAM, USDC_MINT } from "./config";

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const RENT_SYSVAR = address("SysvarRent111111111111111111111111111111111");
/** Anchor discriminator of the faucet's `airdrop`: the first 8 bytes of sha256("global:airdrop"). */
const AIRDROP_DISCRIMINATOR = [113, 173, 36, 238, 38, 152, 22, 117];
/** Bump of the faucet's `["faucet-mint"]` PDA, which is the devnet USDC mint. */
const FAUCET_MINT_BUMP = 255;

/** Devnet only: the faucet program the Collector Crypt docs name mints any amount of devnet USDC to the signer. */
export async function buildFaucetTransaction(owner: Address, usdc: bigint): Promise<Uint8Array> {
  const [token] = await findAssociatedTokenPda({
    owner,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
  const data = new Uint8Array(17);
  data.set(AIRDROP_DISCRIMINATOR, 0);
  data[8] = FAUCET_MINT_BUMP;
  new DataView(data.buffer).setBigUint64(9, usdc * 1_000_000n, true);
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(owner, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) =>
      appendTransactionMessageInstruction(
        {
          programAddress: USDC_FAUCET_PROGRAM,
          data,
          accounts: [
            { address: USDC_MINT, role: AccountRole.WRITABLE },
            { address: token, role: AccountRole.WRITABLE },
            { address: owner, role: AccountRole.WRITABLE_SIGNER },
            { address: owner, role: AccountRole.READONLY },
            { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
            { address: TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
            { address: ASSOCIATED_TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
            { address: RENT_SYSVAR, role: AccountRole.READONLY },
          ],
        },
        m,
      ),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}
