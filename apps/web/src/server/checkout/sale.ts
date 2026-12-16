import {
  BUBBLEGUM_PROGRAM_ADDRESS,
  MPL_CORE_PROGRAM_ADDRESS,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import { WSOL_MINT } from "@/lib/tokenVerdict";
import { compressedCardOf } from "../purchases/delivery";
import type { SaleRead, SwapRead } from "./routes";

/** Programs that include the Card address in their accounts. */
const CARD_PROGRAMS: readonly string[] = [MPL_CORE_PROGRAM_ADDRESS, TOKEN_METADATA_PROGRAM_ADDRESS];

/** Whether the transaction moves `card` out of `wallet`: a Core or Token Metadata transfer, or a compressed one. */
export const movesCard = (read: SaleRead, card: string, wallet: string) =>
  read.instructions.some((ix) =>
    ix.program === BUBBLEGUM_PROGRAM_ADDRESS
      ? ix.compressedCard === card &&
        ix.accounts[3] === wallet &&
        !!ix.accounts[5] &&
        ix.accounts[5] !== wallet
      : CARD_PROGRAMS.includes(ix.program) && ix.accounts.includes(card),
  );

/** Version 1 transactions are on mainnet (seen 2026-12-10); asking for them also returns legacy and version 0 ones. */
export const READ_TX = {
  encoding: "json",
  commitment: "finalized",
  maxSupportedTransactionVersion: 1,
} as const;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : undefined;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

type TokenBalance = { owner?: string; mint?: string; uiTokenAmount?: { amount?: string; decimals?: number } };

/** The parts of `getTransaction`'s `json` answer every check reads; undefined for an empty or malformed answer. */
export function readTransaction(result: unknown) {
  const tx = obj(result);
  const meta = obj(tx?.meta);
  const message = obj(obj(tx?.transaction)?.message);
  const header = obj(message?.header);
  if (!tx || !meta || !message || !header || meta.err === undefined) return undefined;
  if (meta.err === null && (!Array.isArray(meta.preTokenBalances) || !Array.isArray(meta.postTokenBalances)))
    return undefined;
  const loaded = obj(meta.loadedAddresses);
  const keys = [...strings(message.accountKeys), ...strings(loaded?.writable), ...strings(loaded?.readonly)];
  /** Each owner's change of one mint across the transaction, in base units, and the mint's decimals where listed. */
  const tokenChange = (mint: string) => {
    const change: Record<string, bigint> = {};
    let decimals: number | undefined;
    const add = (list: unknown, sign: 1n | -1n) => {
      for (const b of (Array.isArray(list) ? list : []) as TokenBalance[]) {
        if (!b || typeof b.mint !== "string") return false;
        if (b.mint !== mint) continue;
        const { amount, decimals: places } = b.uiTokenAmount ?? {};
        if (!b.owner || typeof amount !== "string" || !/^\d+$/.test(amount)) return false;
        if (places !== undefined) {
          if (
            !Number.isInteger(places) ||
            places < 0 ||
            places > 255 ||
            (decimals !== undefined && places !== decimals)
          )
            return false;
          decimals = places;
        }
        change[b.owner] = (change[b.owner] ?? 0n) + sign * BigInt(amount);
      }
      return true;
    };
    if (!add(meta.postTokenBalances, 1n) || !add(meta.preTokenBalances, -1n)) return undefined;
    return { change, decimals };
  };
  return {
    keys,
    signers: keys.slice(0, Number(header.numRequiredSignatures) || 0),
    message,
    meta,
    tokenChange,
    failed: meta.err !== null,
    blockTime: typeof tx.blockTime === "number" ? tx.blockTime : null,
    slot: typeof tx.slot === "number" ? BigInt(tx.slot) : null,
  };
}

/** Reads `getTransaction`'s `json` answer into what the sale check judges; an empty or malformed answer reads as none. */
export function saleFromTransaction(result: unknown, usdcMint: string): SaleRead | undefined {
  const tx = readTransaction(result);
  if (!tx) return undefined;
  const usdc = tx.tokenChange(usdcMint);
  if (!usdc) return undefined;
  const instructions = (Array.isArray(tx.message.instructions) ? tx.message.instructions : []).flatMap(
    (raw) => {
      const ix = obj(raw);
      const program = tx.keys[Number(ix?.programIdIndex)];
      if (!ix || !program) return [];
      const accounts = (Array.isArray(ix.accounts) ? ix.accounts : []).map((i) => tx.keys[Number(i)] ?? "");
      if (program === BUBBLEGUM_PROGRAM_ADDRESS)
        return [{ program, accounts, compressedCard: compressedCardOf(accounts, ix.data) }];
      return [{ program, accounts }];
    },
  );
  return {
    failed: tx.failed,
    signers: tx.signers,
    instructions,
    usdcChange: usdc.change,
    blockTime: tx.blockTime,
    slot: tx.slot,
  };
}

const SOL_DECIMALS = 9;

/**
 * Reads a swap of the wallet's USDC into a token. For SOL, what the wallet received is its lamports' change with the
 * transaction's fee added back when it paid it, plus any wrapped SOL it still holds: Jupiter unwraps SOL by default.
 */
export function swapFromTransaction(
  result: unknown,
  of: { wallet: string; mint: string; usdcMint: string },
): SwapRead | "invalid" | undefined {
  if (result == null) return undefined;
  const tx = readTransaction(result);
  if (!tx) return "invalid";
  const token = tx.tokenChange(of.mint);
  const usdc = tx.tokenChange(of.usdcMint);
  if (!token || !usdc) return "invalid";
  if (token.change[of.wallet] && token.decimals === undefined) return "invalid";
  let received = token.change[of.wallet] ?? 0n;
  if (of.mint === WSOL_MINT) {
    const at = tx.keys.indexOf(of.wallet);
    const pre = Array.isArray(tx.meta.preBalances) ? tx.meta.preBalances : [];
    const post = Array.isArray(tx.meta.postBalances) ? tx.meta.postBalances : [];
    if (at >= 0 && typeof pre[at] === "number" && typeof post[at] === "number") {
      const fee = at === 0 && typeof tx.meta.fee === "number" ? BigInt(tx.meta.fee) : 0n;
      received += BigInt(post[at]) - BigInt(pre[at]) + fee;
    }
  }
  return {
    failed: tx.failed,
    signers: tx.signers,
    usdcChange: usdc.change[of.wallet] ?? 0n,
    received,
    decimals: token.decimals ?? (of.mint === WSOL_MINT ? SOL_DECIMALS : 0),
    blockTime: tx.blockTime,
    slot: tx.slot,
  };
}
