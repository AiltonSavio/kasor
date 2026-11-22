import { fetchMaybeConfig, findConfigPda } from "@card-margin/sdk";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstruction,
  type Base64EncodedWireTransaction,
  compileTransaction,
  createSolanaRpc,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  type Signature,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  unwrapOption,
} from "@solana/kit";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { type Limits, SPEC_LIMITS } from "./borrow";
import { RPC_URL, USDC_FAUCET_PROGRAM, USDC_MINT } from "./config";

export const rpc = createSolanaRpc(RPC_URL);

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const RENT_SYSVAR = address("SysvarRent111111111111111111111111111111111");
/** Anchor discriminator of the faucet's `airdrop`: the first 8 bytes of sha256("global:airdrop"). */
const AIRDROP_DISCRIMINATOR = [113, 173, 36, 238, 38, 152, 22, 117];
/** Bump of the faucet's `["faucet-mint"]` PDA, which is the devnet USDC mint. */
const FAUCET_MINT_BUMP = 255;

/** The amount of an SPL token account: the u64 at byte 64. */
export function tokenAccountAmount(data: Uint8Array): bigint {
  if (data.length < 72) throw new Error("Not a token account");
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
}

/** The wallet's USDC; 0 when it has no token account yet. Any RPC failure is thrown, never read as zero. */
export async function usdcBalance(owner: Address): Promise<bigint> {
  const [token] = await findAssociatedTokenPda({
    owner,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
  const { value } = await rpc.getAccountInfo(token, { commitment: "confirmed", encoding: "base64" }).send();
  return value ? tokenAccountAmount(fromBase64(value.data[0])) : 0n;
}

export type LimitsRead = { limits: Limits; source: "chain" | "spec" };

/** The Config's limits from the chain; the spec's table when the Config cannot be read. */
export async function readLimits(): Promise<LimitsRead> {
  try {
    const [pda] = await findConfigPda();
    const account = await fetchMaybeConfig(rpc, pda, { commitment: "confirmed" });
    if (account.exists) {
      const l = account.data.limits;
      return {
        source: "chain",
        limits: {
          maxDrawBps: l.maxDrawBps,
          feeBps: l.feeBps,
          minDraw: l.minDraw,
          maxLoan: l.maxLoan,
          maxOutstanding: l.maxOutstanding,
          windowBufferSecs: l.windowBufferSecs,
          minTimeLeftSecs: l.minTimeLeftSecs,
          maxWindowSecs: l.maxWindowSecs,
          longestLoanSecs: unwrapOption(l.longestLoanSecs) ?? undefined,
        },
      };
    }
  } catch {
    // fall through to the spec's table
  }
  return { source: "spec", limits: SPEC_LIMITS };
}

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

export const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Sends a signed transaction through the RPC and waits until it is confirmed; throws when it failed. */
export async function sendAndConfirm(signed: Uint8Array): Promise<Signature> {
  const signature = await rpc
    .sendTransaction(toBase64(signed) as Base64EncodedWireTransaction, {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  for (let i = 0; i < 60; i++) {
    const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
    if (status?.err)
      throw new Error(
        `The transaction failed on chain: ${JSON.stringify(status.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
      );
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized")
      return signature;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`The transaction did not confirm in time: ${signature}`);
}
