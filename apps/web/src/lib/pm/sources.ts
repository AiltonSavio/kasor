import { formatExact } from "../money";
import type { Network } from "./market";
import networks from "./networks.json";
import { closesAt, MIN_PACK_USDC, type Template, TREASURY } from "./rules";

/** A pack purchase's memo ends ":open", or since December 2026 on devnet ":open:v22142:cd6d…" (a version and a hash). */
const PACK_OPEN = /:open(?::v\d+:[0-9a-f]+)?$/;

export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;
export type Deps = { rpc: Rpc };
export type Resolution = { answer: "yes" | "no"; lines: string[] };

const PAGE = 1000;
const PARALLEL = 4;

type Candidate = { signature: string; blockTime: number };

async function openedBetween(rpc: Rpc, account: string, from: number, to: number): Promise<Candidate[]> {
  const found: Candidate[] = [];
  let before: string | undefined;
  for (;;) {
    const page = (await rpc("getSignaturesForAddress", [
      account,
      { limit: PAGE, before, commitment: "finalized" },
    ])) as {
      signature: string;
      blockTime: number | null;
      memo: string | null;
      err: unknown;
    }[];
    const oldest = page.at(-1);
    if (!oldest) throw new Error("The account's history does not reach back to the start of the day.");
    for (const s of page) {
      if (s.blockTime === null) throw new Error(`Transaction ${s.signature} has no block time.`);
      if (s.blockTime >= to || s.blockTime < from || s.err) continue;
      if ((s.memo ?? "").split("; ").some((m) => PACK_OPEN.test(m)))
        found.push({ signature: s.signature, blockTime: s.blockTime });
    }
    if (oldest.blockTime === null || oldest.blockTime < from) return found;
    before = oldest.signature;
  }
}

async function paidIn(rpc: Rpc, account: string, mint: string, signature: string): Promise<bigint> {
  type Balance = { accountIndex: number; mint: string; uiTokenAmount: { amount: string } };
  const tx = (await rpc("getTransaction", [
    signature,
    { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 0 },
  ])) as {
    meta: { err: unknown; preTokenBalances?: Balance[]; postTokenBalances?: Balance[] };
    transaction: { message: { accountKeys: { pubkey: string }[] } };
  } | null;
  if (!tx || tx.meta.err) throw new Error(`Transaction ${signature} could not be read.`);
  const index = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey === account);
  const amount = (list: Balance[] | undefined) =>
    BigInt(list?.find((b) => b.accountIndex === index && b.mint === mint)?.uiTokenAmount.amount ?? 0);
  return index < 0 ? 0n : amount(tx.meta.postTokenBalances) - amount(tx.meta.preTokenBalances);
}

async function purchasesBetween(rpc: Rpc, account: string, mint: string, from: number, to: number) {
  const opened = await openedBetween(rpc, account, from, to);
  const paid = await inParallel(opened, (c) => paidIn(rpc, account, mint, c.signature));
  return paid.filter((p) => p >= MIN_PACK_USDC);
}

async function inParallel<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await run(items[i]);
      }
    }),
  );
  return out;
}

export async function resolveTemplate(t: Template, network: Network, deps: Deps): Promise<Resolution> {
  const to = closesAt(t);
  const from = to - 86400;
  const account = TREASURY[network];
  const mint = networks[network].loanMint;
  const paid = await purchasesBetween(deps.rpc, account, mint, from, to);
  const query = `getSignaturesForAddress ${account} (finalized), memo ending ":open" or ":open:v<version>:<hash>", no error, block time ${from} <= t < ${to} (${t.day} UTC), USDC mint ${mint}, each adding at least ${formatExact(MIN_PACK_USDC)} to the account (getTransaction, finalized)`;
  if (t.kind === "count")
    return {
      answer: paid.length > t.threshold ? "yes" : "no",
      lines: [query, `${paid.length} pack purchases; the rule needs more than ${t.threshold}.`],
    };
  const total = paid.reduce((a, b) => a + b, 0n);
  return {
    answer: total > BigInt(t.threshold) * 1_000_000n ? "yes" : "no",
    lines: [
      query,
      `${paid.length} pack purchases paid ${formatExact(total)}; the rule needs more than ${t.threshold}.`,
    ],
  };
}

const SAMPLE = 25;

/**
 * An estimate of pack purchases and dollars for `days` UTC days ending with `lastDay`, to pick a market's threshold
 * (resolution never uses it, see `resolveTemplate`): the memo-marked purchases of one scan of the account's
 * signatures, and the mean amount of up to SAMPLE of them read in full.
 */
export async function packDays(deps: Deps, network: Network, lastDay: string, days: number) {
  const account = TREASURY[network];
  const to = closesAt({ kind: "count", day: lastDay, threshold: 1 });
  const from = to - days * 86400;
  const opened = await openedBetween(deps.rpc, account, from, to);
  const step = Math.max(1, Math.floor(opened.length / SAMPLE));
  const sample = opened.filter((_, i) => i % step === 0).slice(0, SAMPLE);
  const paid = (
    await inParallel(sample, (c) => paidIn(deps.rpc, account, networks[network].loanMint, c.signature))
  ).filter((p) => p >= MIN_PACK_USDC);
  const mean = paid.length ? Number(paid.reduce((a, b) => a + b, 0n) / BigInt(paid.length) / 1_000_000n) : 0;
  return Array.from({ length: days }, (_, i) => {
    const start = from + i * 86400;
    const count = opened.filter((c) => c.blockTime >= start && c.blockTime < start + 86400).length;
    return { day: new Date(start * 1000).toISOString().slice(0, 10), count, volumeUsd: count * mean };
  });
}
