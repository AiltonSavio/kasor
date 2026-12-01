import type { MarketRule, Network } from "./market";

/** Collector Crypt's USDC treasury account: every pack purchase pays into it. Same values as `CC_TREASURY_ACCOUNT` in `apps/service/README.md`. */
export const TREASURY: Record<Network, string> = {
  mainnet: "D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk",
  devnet: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
};
/** Pyth's SOL/USD price feed (the same id on every network). */
export const PYTH_SOL_USD = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
/** The most bytes a market's name holds. */
export const TITLE_BYTES = 64;

/**
 * A market the operator can open from a template: the title holds every parameter, so the chain is the only record
 * and any title can be read back into its rule. `day` is a UTC date, `at` unix seconds on a whole minute,
 * `strike` US cents, and `threshold` whole USD (volume) or whole packs (count).
 */
export type Template =
  | { kind: "volume"; day: string; threshold: number }
  | { kind: "count"; day: string; threshold: number }
  | { kind: "sol"; at: number; strike: number };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayStart(day: string): number | undefined {
  const m = DAY.exec(day);
  if (!m) return undefined;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === day ? ms / 1000 : undefined;
}
const stamp = (at: number) => new Date(at * 1000).toISOString().slice(0, 16).replace("T", " ");
const dollars = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

function check(t: Template) {
  if (t.kind === "sol") {
    if (!Number.isSafeInteger(t.at) || t.at % 60 !== 0)
      throw new Error("The price time must be on a whole minute.");
    if (!Number.isSafeInteger(t.strike) || t.strike <= 0) throw new Error("The price must be above zero.");
  } else {
    if (dayStart(t.day) === undefined) throw new Error("The day must be a real UTC date, YYYY-MM-DD.");
    if (!Number.isSafeInteger(t.threshold) || t.threshold <= 0)
      throw new Error("The threshold must be a whole number above zero.");
  }
}

export function buildTitle(t: Template): string {
  check(t);
  const title =
    t.kind === "volume"
      ? `Pack sales on ${t.day} UTC above $${t.threshold}?`
      : t.kind === "count"
        ? `Packs bought on ${t.day} UTC: more than ${t.threshold}?`
        : `SOL above $${dollars(t.strike)} on ${stamp(t.at).replace(" ", " at ")} UTC?`;
  if (Buffer.byteLength(title) > TITLE_BYTES) throw new Error(`The title is over ${TITLE_BYTES} bytes.`);
  return title;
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
  const sol = /^SOL above \$(\d+)\.(\d{2}) on (\d{4}-\d{2}-\d{2}) at (\d{2}):(\d{2}) UTC\?$/.exec(title);
  const start = sol ? dayStart(sol[3]) : undefined;
  if (sol && start !== undefined)
    return {
      kind: "sol",
      at: start + Number(sol[4]) * 3600 + Number(sol[5]) * 60,
      strike: Number(sol[1]) * 100 + Number(sol[2]),
    };
  return undefined;
}

/** When the data the rule reads is complete, in unix seconds. A market must not close before it. */
export function closesAt(t: Template): number {
  check(t);
  if (t.kind === "sol") return t.at;
  return (dayStart(t.day) as number) + 86400;
}

const account = (network: Network) => TREASURY[network];
const solscan = (network: Network) =>
  `https://solscan.io/account/${account(network)}${network === "devnet" ? "?cluster=devnet" : ""}`;

export function ruleFor(title: string, network: Network): MarketRule | undefined {
  const t = parseTitle(title);
  if (!t) return undefined;
  if (t.kind === "sol")
    return {
      text: `Yes if the SOL price is above $${dollars(t.strike)} at ${stamp(t.at)} UTC. Otherwise No.`,
      source: "Pyth Network SOL/USD price feed, the first price published at or after that time.",
      verifyUrl: "https://insights.pyth.network/price-feeds/Crypto.SOL%2FUSD",
    };
  const source = `USDC paid into Collector Crypt's treasury account ${account(network)} on Solana ${network}, counting pack purchases only.`;
  return {
    text:
      t.kind === "volume"
        ? `Yes if more than $${t.threshold} in USDC is paid for packs on ${t.day} (00:00 to 24:00 UTC). Otherwise No.`
        : `Yes if more than ${t.threshold} packs are bought on ${t.day} (00:00 to 24:00 UTC). Otherwise No.`,
    source,
    verifyUrl: solscan(network),
  };
}
