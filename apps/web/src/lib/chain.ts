import {
  type AttemptChain,
  type AttemptOutcome,
  fetchMaybeConfig,
  findConfigPda,
  findPoolTokenAddress,
  resolveAttempt,
  rpcAttemptChain,
  type SeenStatus,
} from "@kasor/sdk";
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

/** Every read and send asks again when the RPC is busy, so a stretch of 429s does not reach the Player at the first one. */
export const rpc = createRetryingRpc(RPC_URL);

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const RENT_SYSVAR = address("SysvarRent111111111111111111111111111111111");
/** Anchor discriminator of the faucet's `airdrop`: the first 8 bytes of sha256("global:airdrop"). */
const AIRDROP_DISCRIMINATOR = [113, 173, 36, 238, 38, 152, 22, 117];
/** Bump of the faucet's `["faucet-mint"]` PDA, which is the devnet USDC mint. */
const FAUCET_MINT_BUMP = 255;

/** The wallet's SOL in lamports. */
export async function solBalance(owner: Address): Promise<bigint> {
  return (await rpc.getBalance(owner, { commitment: "confirmed" }).send()).value;
}

/** The amount of an SPL token account: the u64 at byte 64. */
export function tokenAccountAmount(data: Uint8Array): bigint {
  if (data.length < 72) throw new Error("Not a token account");
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
}

/** The wallet's balance of `mint`; 0 when it has no token account yet. Any RPC failure is thrown, never read as zero. */
export async function tokenBalance(owner: Address, mint: Address): Promise<bigint> {
  const [token] = await findAssociatedTokenPda({ owner, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint });
  const { value } = await rpc.getAccountInfo(token, { commitment: "confirmed", encoding: "base64" }).send();
  return value ? tokenAccountAmount(fromBase64(value.data[0])) : 0n;
}

/** The wallet's USDC; 0 when it has no token account yet. Any RPC failure is thrown, never read as zero. */
export const usdcBalance = (owner: Address): Promise<bigint> => tokenBalance(owner, USDC_MINT);

/** The Config's accounts a Draw is checked against: who the Attestor is, Collector Crypt's policy and the USDC mint. */
export type DrawConfig = { attestor: Address; ccPolicy: Address; usdcMint: Address };

/** Read from the chain, never from the server: the browser checks the Draw against what the Config itself says. */
export async function readDrawConfig(): Promise<DrawConfig> {
  const [pda] = await findConfigPda();
  const account = await fetchMaybeConfig(rpc, pda, { commitment: "confirmed" });
  if (!account.exists) throw new Error("The Config could not be read");
  const { attestor, ccPolicy, usdcMint } = account.data;
  return { attestor, ccPolicy, usdcMint };
}

/** Loan limits as the chain's Config states them; there is no other source. */
export type LimitsRead = { limits: Limits; source: "chain" };

/** What the Pool's USDC token account holds; undefined when it cannot be read, which leaves the Pool's funds out of the limit. */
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

/**
 * The Config's limits from the chain. A Config that cannot be read throws: the spec's table is no stand-in, because its Loan
 * length is not the cluster's (72 hours against devnet's 30-day window), and a Deadline worked out from it hides every market.
 */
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

/** A signed transaction's id: its first signature (the fee payer's), in base58. The wire starts with the signature count. */
export const transactionSignature = (signed: Uint8Array): string =>
  getBase58Decoder().decode(signed.slice(1, 65));

/** The transaction's blockhash expired before it landed: it can never land now, so the Player may try again. */
export class TransactionExpired extends Error {
  constructor() {
    super(
      "The approval took too long and the transaction expired before it was sent through. Nothing was charged. Try again.",
    );
    this.name = "TransactionExpired";
  }
}

/** The wait for a sent transaction gave up without learning its fate: it may have landed. */
/** A read before the transaction was sent failed: nothing left, so trying again is safe. Keeps the read's own words. */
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

/**
 * Whether a send that failed is known never to have landed: the RPC refused it in preflight, the chain failed it, or its blockhash
 * expired with the chain never having seen it. Anything else (a lost answer, a gateway error from our own proxy after the
 * transaction may have gone upstream, an unknown confirmation) is not evidence: what was signed stays pending for the chain to settle.
 */
export function definitelyNotLanded(error: unknown): boolean {
  if (error instanceof TransactionExpired) return true;
  if (error instanceof Error && error.message === ON_CHAIN_FAILURE) return true;
  for (let e: unknown = error, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if (isSolanaError(e, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE))
      return true;
  }
  return false;
}

/** Whether a failed send may still have landed: its answer was lost, or its confirmation never came. Never offer the same action again on one. */
export const mayHaveLanded = (error: unknown): boolean =>
  error instanceof SendMaybeLanded || error instanceof ConfirmationUnknown;

export type ConfirmDeps = {
  /** What the chain says of the signature, or undefined when it has not seen it. */
  status: () => Promise<SeenStatus | undefined>;
  blockHeight: () => Promise<bigint>;
  sleep: (ms: number) => Promise<void>;
};

/**
 * Waits for a sent transaction: returns when it is confirmed, throws when its failure is confirmed, and throws
 * `TransactionExpired` once the chain has passed `lastValidBlockHeight` without the transaction landing.
 */
async function settle(deps: ConfirmDeps, lastValidBlockHeight: bigint | undefined): Promise<void> {
  const chain: AttemptChain = { status: () => deps.status(), blockHeight: deps.blockHeight };
  // A read the network refuses (the public RPC rate-limits) says nothing about the transaction, which may already have landed:
  // wait and ask again, and give up only when the reads keep failing.
  let failedLooks = 0;
  let seen = false;
  for (let i = 0; i < 90; i++) {
    let decided: AttemptOutcome;
    try {
      decided = await resolveAttempt({ signature: "", lastValidBlockHeight }, chain);
      failedLooks = 0;
    } catch {
      if (++failedLooks >= 12) {
        throw new ConfirmationUnknown(
          "Could not read the result from the network. The transaction may have gone through: check before trying again.",
        );
      }
      await deps.sleep(2000);
      continue;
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
    seen = decided.seen;
    await deps.sleep(1000);
  }
  throw new ConfirmationUnknown(
    seen
      ? "The transaction has not confirmed yet. Check your wallet before trying again."
      : "The transaction did not confirm in time. Check your wallet before trying again.",
  );
}

/** Waits for the transaction to confirm, then announces it so every balance on screen is read again. */
export async function waitForConfirmation(
  deps: ConfirmDeps,
  lastValidBlockHeight: bigint | undefined,
): Promise<void> {
  await settle(deps, lastValidBlockHeight);
  announceConfirmed();
}

/**
 * Sends a signed transaction through the RPC and waits until it is confirmed. With `lastValidBlockHeight` (the
 * Attestor returns it with a Draw) a transaction that expired unsent is reported as expired.
 */
/** Waits for a transaction that is already on its way (sent here or by Collector Crypt's server) to confirm. */
export async function confirmSignature(signature: Signature, lastValidBlockHeight?: bigint): Promise<void> {
  const justSent = rpcAttemptChain(rpc, "recent");
  await waitForConfirmation(
    {
      status: () => justSent.status(signature),
      blockHeight: justSent.blockHeight,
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
    // The transaction was already on its way: a dropped answer does not say it did not land.
    throw connectionLost(error) ? new SendMaybeLanded(error) : error;
  }
}
