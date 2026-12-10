import type { SaleRead } from "./routes";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : undefined;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

type TokenBalance = { owner?: string; mint?: string; uiTokenAmount?: { amount?: string } };

/** Reads `getTransaction`'s `json` answer into what the sale check judges; an empty or malformed answer reads as none. */
export function saleFromTransaction(result: unknown, usdcMint: string): SaleRead | undefined {
  const tx = obj(result);
  const meta = obj(tx?.meta);
  const message = obj(obj(tx?.transaction)?.message);
  const header = obj(message?.header);
  if (!tx || !meta || !message || !header) return undefined;
  const loaded = obj(meta.loadedAddresses);
  const keys = [...strings(message.accountKeys), ...strings(loaded?.writable), ...strings(loaded?.readonly)];
  const signers = keys.slice(0, Number(header.numRequiredSignatures) || 0);
  const instructions = (Array.isArray(message.instructions) ? message.instructions : []).flatMap((raw) => {
    const ix = obj(raw);
    const program = keys[Number(ix?.programIdIndex)];
    if (!ix || !program) return [];
    const accounts = (Array.isArray(ix.accounts) ? ix.accounts : []).map((i) => keys[Number(i)] ?? "");
    return [{ program, accounts }];
  });
  const usdcChange: Record<string, bigint> = {};
  const add = (list: unknown, sign: 1n | -1n) => {
    for (const b of (Array.isArray(list) ? list : []) as TokenBalance[]) {
      if (b.mint !== usdcMint || !b.owner) continue;
      usdcChange[b.owner] = (usdcChange[b.owner] ?? 0n) + sign * BigInt(b.uiTokenAmount?.amount ?? "0");
    }
  };
  add(meta.postTokenBalances, 1n);
  add(meta.preTokenBalances, -1n);
  return {
    failed: meta.err !== null && meta.err !== undefined,
    signers,
    instructions,
    usdcChange,
    blockTime: typeof tx.blockTime === "number" ? tx.blockTime : null,
  };
}
