import { formatCents, formatExact } from "../money";
import type { Network } from "./market";
import networks from "./networks.json";
import { closesAt, MIN_PACK_USDC, PYTH_SOL_USD, type Template, TREASURY } from "./rules";

/** A Solana JSON-RPC call that returns the `result` field. */
export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;
export type Deps = { rpc: Rpc; fetch: typeof fetch; pythKey?: string };
/** The answer, with every number and the exact query behind it, for the operator to read before signing. */
export type Resolution = { answer: "yes" | "no"; lines: string[] };

export const HERMES = "https://hermes.pyth.network";
/** A price published later than this after the close is not "the first price at the close". */
const PRICE_SLACK_SECS = 120;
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

async function packs(
  t: Extract<Template, { kind: "volume" | "count" }>,
  network: Network,
  deps: Deps,
): Promise<Resolution> {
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

type Price = { price: string; expo: number; publish_time: number };

/** One Hermes price for the feed, at `time` or the latest; Hermes refuses a request without the key. */
async function hermesPrice(deps: Deps, time: number | "latest"): Promise<{ url: string; price: Price }> {
  if (!deps.pythKey)
    throw new Error("Set PYTH_API_KEY: Hermes no longer serves prices without a Pyth API key.");
  const url = `${HERMES}/v2/updates/price/${time}?ids[]=${PYTH_SOL_USD}&parsed=true&encoding=hex`;
  const res = await deps.fetch(url, { headers: { Authorization: `Bearer ${deps.pythKey}` } });
  if (!res.ok) throw new Error(`Pyth Hermes answered ${res.status}.`);
  const feed = ((await res.json()) as { parsed?: { id: string; price: Price }[] }).parsed?.find(
    (p) => p.id === PYTH_SOL_USD,
  );
  if (!feed) throw new Error("Pyth Hermes returned no SOL/USD price.");
  return { url, price: feed.price };
}

/** The SOL price now, in US cents, for a market that asks whether SOL closes above where it is today. */
export async function latestSolCents(deps: Deps): Promise<number> {
  const { price, expo } = (await hermesPrice(deps, "latest")).price;
  return Math.round(Number(price) * 10 ** expo * 100);
}

async function solPrice(t: Extract<Template, { kind: "sol" }>, deps: Deps): Promise<Resolution> {
  const { url, price: feed } = await hermesPrice(deps, t.at);
  const { price, expo, publish_time } = feed;
  if (publish_time < t.at)
    throw new Error(`Pyth's price was published before the close (${publish_time} < ${t.at}).`);
  if (publish_time > t.at + PRICE_SLACK_SECS)
    throw new Error(`Pyth's first price after the close came ${publish_time - t.at} s after it.`);
  if (expo > 0) throw new Error("Unexpected Pyth exponent.");
  // price * 10^expo > strike / 100  <=>  price * 100 > strike * 10^-expo
  const above = BigInt(price) * 100n > BigInt(t.strike) * 10n ** BigInt(-expo);
  return {
    answer: above ? "yes" : "no",
    lines: [
      `GET ${url} (Bearer key)`,
      `SOL/USD price ${price} x 10^${expo} (about $${(Number(price) * 10 ** expo).toFixed(Math.min(8, -expo))}), published ${publish_time}; the rule needs above ${formatCents(BigInt(t.strike) * 10_000n)}.`,
    ],
  };
}

export async function resolveTemplate(t: Template, network: Network, deps: Deps): Promise<Resolution> {
  return t.kind === "sol" ? solPrice(t, deps) : packs(t, network, deps);
}
