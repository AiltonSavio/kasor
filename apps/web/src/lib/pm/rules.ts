import { formatUsdc } from "../money";
import type { MarketRule, Network } from "./market";
import networks from "./networks.json";

/** Collector Crypt's USDC treasury account: every pack purchase pays into it. Same values as `CC_TREASURY_ACCOUNT` in `apps/service/README.md`. */
export const TREASURY: Record<Network, string> = {
  mainnet: "D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk",
  devnet: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
};
/** The cheapest pack the app lists, in USDC base units. A purchase raises the treasury by at least this much; less is a transfer that is not a pack. */
export const MIN_PACK_USDC = 25_000_000n;
/** The most bytes a market's name holds. */
export const TITLE_BYTES = 64;

/**
 * A market the operator can open from a template: the title holds every parameter, so the chain is the only record
 * and any title can be read back into its rule. `day` is a UTC date and `threshold` whole USD (volume) or whole packs (count).
 */
export type Template =
  | { kind: "volume"; day: string; threshold: number }
  | { kind: "count"; day: string; threshold: number };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayStart(day: string): number | undefined {
  const m = DAY.exec(day);
  if (!m) return undefined;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === day ? ms / 1000 : undefined;
}

export function buildTitle(t: Template): string {
  closesAt(t);
  const title =
    t.kind === "volume"
      ? `Pack sales on ${t.day} UTC above $${t.threshold}?`
      : `Packs bought on ${t.day} UTC: more than ${t.threshold}?`;
  if (Buffer.byteLength(title) > TITLE_BYTES) throw new Error(`The title is over ${TITLE_BYTES} bytes.`);
  return title;
}

/** What a Player is shown of a market, beside the on-chain question it resolves on. */
export type MarketCategory = "sales" | "packs" | "other";
export type MarketDisplay = { short: string; category: MarketCategory };

const dollars = (n: number) => `$${n.toLocaleString("en-US")}`;

/** The template's short title and category, as a Player reads them at `now`. */
export function templateDisplay(t: Template, now: number): MarketDisplay {
  const when = dayWords(t.day, now);
  return t.kind === "volume"
    ? { short: `Packs sold ${when} above ${dollars(t.threshold)}?`, category: "sales" }
    : { short: `More than ${t.threshold.toLocaleString("en-US")} packs ${when}?`, category: "packs" };
}

/** The template's UTC day as the Player reads it beside today's UTC day: the rule counts UTC days. */
function dayWords(day: string, now: number): string {
  const start = dayStart(day);
  if (start === undefined) return day;
  const todayStart = Math.floor(now / 86400) * 86400;
  const away = Math.round((start - todayStart) / 86400);
  if (away === 0) return "today";
  if (away === 1) return "tomorrow";
  if (away === -1) return "yesterday";
  const date = new Date(start * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `on ${date}`;
}

/** The template that wrote `title`, or undefined when none did. A title that does not read back to itself is not ours. */
export function parseTitle(title: string): Template | undefined {
  const parsed = readTitle(title);
  if (!parsed) return undefined;
  try {
    return buildTitle(parsed) === title ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function readTitle(title: string): Template | undefined {
  const volume = /^Pack sales on (\S+) UTC above \$(\d+)\?$/.exec(title);
  if (volume) return { kind: "volume", day: volume[1], threshold: Number(volume[2]) };
  const count = /^Packs bought on (\S+) UTC: more than (\d+)\?$/.exec(title);
  if (count) return { kind: "count", day: count[1], threshold: Number(count[2]) };
  return undefined;
}

/** When the data the rule reads is complete, in unix seconds. A market must not close before it. Throws when the template's parameters are not valid. */
export function closesAt(t: Template): number {
  const start = dayStart(t.day);
  if (start === undefined) throw new Error("The day must be a real UTC date, YYYY-MM-DD.");
  if (!Number.isSafeInteger(t.threshold) || t.threshold <= 0)
    throw new Error("The threshold must be a whole number above zero.");
  return start + 86400;
}

const MIN_PACK = `$${MIN_PACK_USDC / 1_000_000n}`;

/** The most exact public query Solscan takes: the account's USDC transfers in the one UTC day. Its own filter fields; the account page opens whatever the query. */
function transfersUrl(network: Network, day: string): string {
  const to = closesAt({ kind: "count", day, threshold: 1 });
  const query = new URLSearchParams({
    activity_type: "ACTIVITY_SPL_TRANSFER",
    token_address: networks[network].loanMint,
    exclude_amount_zero: "true",
    remove_spam: "false",
  });
  query.append("block_time[]", String(to - 86400));
  query.append("block_time[]", String(to));
  if (network === "devnet") query.set("cluster", "devnet");
  return `https://solscan.io/account/${TREASURY[network]}?${query}#transfers`;
}

export function ruleFor(title: string, network: Network): MarketRule | undefined {
  const t = parseTitle(title);
  if (!t) return undefined;
  return {
    text:
      t.kind === "volume"
        ? `Yes if more than ${formatUsdc(BigInt(t.threshold) * 1_000_000n)} in USDC is paid for packs on ${t.day} (00:00 to 24:00 UTC). Otherwise No.`
        : `Yes if more than ${t.threshold.toLocaleString("en-US")} pack purchases are made on ${t.day} (00:00 to 24:00 UTC). Otherwise No.`,
    source: `Collector Crypt's treasury account ${TREASURY[network]} on Solana ${network}. A purchase is a successful transaction with an :open memo that adds ${MIN_PACK} or more USDC to it, the cheapest pack's price`,
    verifyUrl: transfersUrl(network, t.day),
  };
}
