import { formatExact } from "../money";
import type { Network } from "./market";
import networks from "./networks.json";
import { closesAt, MIN_PACK_USDC, type Template, TREASURY } from "./rules";

/** A Solana JSON-RPC call that returns the `result` field. */
export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;
export type Deps = { rpc: Rpc };
/** The answer, with every number and the exact query behind it, for the operator to read before signing. */
export type Resolution = { answer: "yes" | "no"; lines: string[] };

const PAGE = 1000;
const PARALLEL = 4;

type Candidate = { signature: string; blockTime: number };

/**
 * Every successful transaction in [from, to) whose memo ends in `:open` (Collector Crypt writes `cc-<id>:open`, partners
 * `<name>-<id>:open`; payouts end in `:buyback`), newest first, paged until the day is passed. Most are purchases;
 * `purchasesBetween` keeps the ones that paid.
 */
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
      if ((s.memo ?? "").split("; ").some((m) => m.endsWith(":open")))
        found.push({ signature: s.signature, blockTime: s.blockTime });
    }
    if (oldest.blockTime === null || oldest.blockTime < from) return found;
    before = oldest.signature;
  }
}

/** What the treasury's USDC balance rose by in one transaction, in USDC base units; zero when it holds no USDC balance or fell. */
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

/** What each pack purchase in [from, to) paid, in USDC base units. A transaction that adds less than the cheapest pack is not a purchase. */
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
  const query = `getSignaturesForAddress ${account} (finalized), memo ending ":open", no error, block time ${from} <= t < ${to} (${t.day} UTC), USDC mint ${mint}, each adding at least ${formatExact(MIN_PACK_USDC)} to the account (getTransaction, finalized)`;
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
