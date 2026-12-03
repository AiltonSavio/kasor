import { fetchMaybeConfig, findConfigPda, findPoolTokenAddress } from "@kasor/sdk";
import { createRetryingRpc } from "@kasor/service/rpc-retry";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstruction,
  type Base64EncodedWireTransaction,
  compileTransaction,
  createTransactionMessage,
  getBase58Decoder,
  getTransactionEncoder,
  isSolanaError,
  pipe,
  type Signature,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  unwrapOption,
} from "@solana/kit";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import type { Limits } from "./borrow";
import { RPC_URL, USDC_FAUCET_PROGRAM, USDC_MINT } from "./config";
import { announceConfirmed } from "./confirmed";
import { connectionLost, ON_CHAIN_FAILURE, SendMaybeLanded } from "./rpcRetry";

export const rpc = createRetryingRpc(RPC_URL);

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const RENT_SYSVAR = address("SysvarRent111111111111111111111111111111111");
const AIRDROP_DISCRIMINATOR = [113, 173, 36, 238, 38, 152, 22, 117];
const FAUCET_MINT_BUMP = 255;

export async function solBalance(owner: Address): Promise<bigint> {
  return (await rpc.getBalance(owner, { commitment: "confirmed" }).send()).value;
}

export function tokenAccountAmount(data: Uint8Array): bigint {
  if (data.length < 72) throw new Error("Not a token account");
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
}

export async function tokenBalance(owner: Address, mint: Address): Promise<bigint> {
  const [token] = await findAssociatedTokenPda({ owner, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint });
  const { value } = await rpc.getAccountInfo(token, { commitment: "confirmed", encoding: "base64" }).send();
  return value ? tokenAccountAmount(fromBase64(value.data[0])) : 0n;
}

export const usdcBalance = (owner: Address): Promise<bigint> => tokenBalance(owner, USDC_MINT);

export type DrawConfig = { attestor: Address; ccPolicy: Address; usdcMint: Address };

export async function readDrawConfig(): Promise<DrawConfig> {
  const [pda] = await findConfigPda();
  const account = await fetchMaybeConfig(rpc, pda, { commitment: "confirmed" });
  if (!account.exists) throw new Error("The Config could not be read");
  const { attestor, ccPolicy, usdcMint } = account.data;
  return { attestor, ccPolicy, usdcMint };
}

export type LimitsRead = { limits: Limits; source: "chain" };

async function readPoolFunds(usdcMint: Address): Promise<bigint | undefined> {
  try {
    const { value } = await rpc
      .getTokenAccountBalance(await findPoolTokenAddress(usdcMint), { commitment: "confirmed" })
      .send();
    return BigInt(value.amount);
  } catch {
    return undefined;
  }
}

export async function readLimits(): Promise<LimitsRead> {
  const [pda] = await findConfigPda();
  const account = await fetchMaybeConfig(rpc, pda, { commitment: "confirmed" });
  if (!account.exists) throw new Error("The Config could not be read");
  const l = account.data.limits;
  const poolFunds = await readPoolFunds(account.data.usdcMint);
  return {
    source: "chain",
    limits: {
      totals: {
        outstandingPrincipal: account.data.outstandingPrincipal,
        forfeitedUnpaid: account.data.forfeitedUnpaid,
        maxOutstanding: l.maxOutstanding,
      },
      ...(poolFunds === undefined ? {} : { poolFunds }),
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

export const transactionSignature = (signed: Uint8Array): string =>
  getBase58Decoder().decode(signed.slice(1, 65));

export class TransactionExpired extends Error {
  constructor() {
    super(
      "The approval took too long and the transaction expired before it was sent through. Nothing was charged. Try again.",
    );
    this.name = "TransactionExpired";
  }
}

export class NotSent extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "NotSent";
  }
}

export class ConfirmationUnknown extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfirmationUnknown";
  }
}

export function definitelyNotLanded(error: unknown): boolean {
  if (error instanceof TransactionExpired) return true;
  if (error instanceof Error && error.message === ON_CHAIN_FAILURE) return true;
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (isSolanaError(e, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE))
      return true;
  }
  return false;
}

export const mayHaveLanded = (error: unknown): boolean =>
  error instanceof SendMaybeLanded || error instanceof ConfirmationUnknown;

export type ConfirmDeps = {
  status: () => Promise<{ err: unknown; confirmed: boolean } | undefined>;
  blockHeight: () => Promise<bigint>;
  sleep: (ms: number) => Promise<void>;
};

async function settle(deps: ConfirmDeps, lastValidBlockHeight: bigint | undefined): Promise<void> {
  // A read the network refuses (the public RPC rate-limits) says nothing about the transaction, which may already have landed:
  // wait and ask again, and give up only when the reads keep failing.
  let failedReads = 0;
  const read = async <T>(fn: () => Promise<T>, resets = false): Promise<{ value: T } | undefined> => {
    try {
      const value = await fn();
      if (resets) failedReads = 0;
      return { value };
    } catch {
      if (++failedReads >= 12) {
        throw new ConfirmationUnknown(
          "Could not read the result from the network. The transaction may have gone through: check before trying again.",
        );
      }
      await deps.sleep(2000);
      return undefined;
    }
  };
  for (let i = 0; i < 90; i++) {
    const status = (await read(deps.status, true))?.value;
    if (status?.err) {
      console.error(
        "transaction failed on chain",
        JSON.stringify(status.err, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
      );
      throw new Error(ON_CHAIN_FAILURE);
    }
    if (status?.confirmed) return;
    const height = lastValidBlockHeight === undefined ? undefined : (await read(deps.blockHeight))?.value;
    if (lastValidBlockHeight !== undefined && height !== undefined && height > lastValidBlockHeight) {
      const final = await deps.status();
      if (final?.err) throw new Error(ON_CHAIN_FAILURE);
      if (final?.confirmed) return;
      if (final)
        throw new ConfirmationUnknown(
          "The transaction has not confirmed yet. Check your wallet before trying again.",
        );
      throw new TransactionExpired();
    }
    await deps.sleep(1000);
  }
  throw new ConfirmationUnknown(
    "The transaction did not confirm in time. Check your wallet before trying again.",
  );
}

export async function waitForConfirmation(
  deps: ConfirmDeps,
  lastValidBlockHeight: bigint | undefined,
): Promise<void> {
  await settle(deps, lastValidBlockHeight);
  announceConfirmed();
}

export async function confirmSignature(signature: Signature, lastValidBlockHeight?: bigint): Promise<void> {
  await waitForConfirmation(
    {
      status: async () => {
        const [s] = (await rpc.getSignatureStatuses([signature]).send()).value;
        if (!s) return undefined;
        return {
          err: s.err,
          confirmed: s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized",
        };
      },
      blockHeight: () => rpc.getBlockHeight({ commitment: "confirmed" }).send(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    },
    lastValidBlockHeight,
  );
}

export async function sendAndConfirm(signed: Uint8Array, lastValidBlockHeight?: bigint): Promise<Signature> {
  if (lastValidBlockHeight !== undefined) {
    let height: bigint;
    try {
      height = await rpc.getBlockHeight({ commitment: "confirmed" }).send();
    } catch (error) {
      throw new NotSent(error);
    }
    if (height > lastValidBlockHeight) throw new TransactionExpired();
  }
  try {
    const signature = await rpc
      .sendTransaction(toBase64(signed) as Base64EncodedWireTransaction, {
        encoding: "base64",
        preflightCommitment: "confirmed",
      })
      .send();
    await confirmSignature(signature, lastValidBlockHeight);
    return signature;
  } catch (error) {
    throw connectionLost(error) ? new SendMaybeLanded(error) : error;
  }
}
