import {
  type Attempt,
  type AttemptChain,
  type AttemptOutcome,
  drawLimitsOf,
  fetchMaybeConfig,
  findAssociatedTokenPda,
  findConfigPda,
  findPoolTokenAddress,
  rpcAttemptChain,
  TOKEN_PROGRAM_ADDRESS,
  waitForAttempt,
} from "@kasor/sdk";
import { createRetryingRpc } from "@kasor/service/rpc-retry";
import {
  type Address,
  type Base64EncodedWireTransaction,
  getBase58Decoder,
  isSolanaError,
  type Signature,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
} from "@solana/kit";
import { fromBase64, toBase64 } from "./base64";
import type { Limits } from "./borrow";
import { RPC_URL, USDC_MINT } from "./config";
import { announceConfirmed } from "./confirmed";
import { connectionLost, ON_CHAIN_FAILURE, SendMaybeLanded } from "./rpcRetry";

export const rpc = createRetryingRpc(RPC_URL);

export async function solBalance(owner: Address): Promise<bigint> {
  return (await rpc.getBalance(owner, { commitment: "confirmed" }).send()).value;
}

/** The amount of an SPL token account: the u64 at byte 64. */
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
  const poolFunds = await readPoolFunds(account.data.usdcMint);
  return {
    source: "chain",
    limits: {
      ...drawLimitsOf(account.data.limits),
      totals: {
        outstandingPrincipal: account.data.outstandingPrincipal,
        forfeitedUnpaid: account.data.forfeitedUnpaid,
      },
      ...(poolFunds === undefined ? {} : { poolFunds }),
    },
  };
}

export { fromBase64, toBase64 };

/** A signed transaction's id: its first signature (the fee payer's), in base58. The wire starts with the signature count. */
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

export type ConfirmDeps = AttemptChain & { sleep?: (ms: number) => Promise<void> };

async function settle(deps: ConfirmDeps, attempt: Attempt): Promise<void> {
  const chain: AttemptChain = { status: deps.status, blockHeight: () => deps.blockHeight().catch(() => 0n) };
  let decided: AttemptOutcome;
  try {
    decided = await waitForAttempt(attempt, chain, {
      more: (looks) => looks < 90,
      failedLooks: { most: 12, everyMs: 2000 },
      sleep: deps.sleep,
    });
  } catch {
    throw new ConfirmationUnknown(
      "Could not read the result from the network. The transaction may have gone through: check before trying again.",
    );
  }
  if (decided.outcome === "landed") return;
  if (decided.outcome === "not-landed") {
    if (decided.why === "expired") throw new TransactionExpired();
    console.error(
      "transaction failed on chain",
      JSON.stringify(decided.err, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
    );
    throw new Error(ON_CHAIN_FAILURE);
  }
  throw new ConfirmationUnknown(
    decided.seen
      ? "The transaction has not confirmed yet. Check your wallet before trying again."
      : "The transaction did not confirm in time. Check your wallet before trying again.",
  );
}

export async function waitForConfirmation(deps: ConfirmDeps, attempt: Attempt): Promise<void> {
  await settle(deps, attempt);
  announceConfirmed();
}

export async function confirmSignature(signature: Signature, lastValidBlockHeight?: bigint): Promise<void> {
  await waitForConfirmation(rpcAttemptChain(rpc, "recent"), { signature, lastValidBlockHeight });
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
