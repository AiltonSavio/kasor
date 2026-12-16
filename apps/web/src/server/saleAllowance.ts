import { TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import { readTokenAllowance } from "@kasor/service";
import type { Network } from "@/lib/config";
import { formatCents } from "@/lib/money";

/** Collector Crypt's USDC account a sale is paid from, by its buyback policy, up to the policy's allowance. */
export const BUYBACK_ACCOUNT: Record<Network, string> = {
  devnet: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
  mainnet: "D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk",
};
/** Under this, the operator is alerted once a day: the allowance ran dry once (34 USDC left on 2026-11-23). */
export const ALERT_BELOW = 2_000_000_000n;
/** `SALE_ALLOWANCE_ALERT_USDC` in whole USDC, else `ALERT_BELOW`. */
export function alertBelow(env: Record<string, string | undefined>): bigint {
  const set = env.SALE_ALLOWANCE_ALERT_USDC;
  return set && /^\d+$/.test(set) ? BigInt(set) * 1_000_000n : ALERT_BELOW;
}
const FRESH_MS = 30_000;
/** A reading the chain cannot refresh still stands this long; after it the allowance is unknown. */
const KEEP_MS = 10 * 60_000;
const ALERT_EVERY_MS = 24 * 60 * 60_000;

export type BuybackAccount = { owner: string; data: Uint8Array } | null;

type RpcCall = <T>(method: string, params: unknown[]) => Promise<T>;

/** Reads the buyback account through `rpc`: its owner and bytes, or null where it does not exist. */
export function buybackAccountReader(rpc: RpcCall, account: string): () => Promise<BuybackAccount> {
  return async () => {
    const { value } = await rpc<{ value: { owner: string; data: [string, string] } | null }>(
      "getAccountInfo",
      [account, { encoding: "base64", commitment: "confirmed" }],
    );
    return value && { owner: value.owner, data: new Uint8Array(Buffer.from(value.data[0], "base64")) };
  };
}

export const usdcWords = (units: bigint) => `${formatCents(units).slice(1)} USDC`;

/** What a sale may be paid at most: the account's allowance to the policy, or nothing when the policy has none. */
export function allowanceOf(account: BuybackAccount, policy: string): bigint {
  if (!account || account.owner !== TOKEN_PROGRAM_ADDRESS) return 0n;
  const read = readTokenAllowance(account.data);
  return read && read.delegate === policy ? read.delegatedAmount : 0n;
}

/**
 * The buyback's allowance, read from the chain at most every half minute, and the one rule a sale is paused by: a
 * price above it (`pauses`). Collector Crypt's sale moves the Card and pays in one transaction, so a sale the allowance
 * cannot pay fails whole; this stops it being offered instead. While the chain cannot be read the allowance is unknown
 * and no sale is paused: the chain still refuses one it cannot pay.
 */
export function saleAllowance(deps: {
  network: Network;
  account: string;
  policy: string;
  alertBelow: bigint;
  now: () => number;
  read: () => Promise<BuybackAccount>;
  alert: (event: string, detail: Record<string, unknown>) => void;
}) {
  let last: { allowance: bigint; at: number } | undefined;
  let alertedAt: number | undefined;
  let reading: Promise<bigint | undefined> | undefined;

  async function read(): Promise<bigint | undefined> {
    const at = deps.now();
    let allowance: bigint;
    try {
      allowance = allowanceOf(await deps.read(), deps.policy);
    } catch (error) {
      console.warn(JSON.stringify({ level: "warn", msg: "buyback-allowance-unread", error: String(error) }));
      return last && at - last.at < KEEP_MS ? last.allowance : undefined;
    }
    last = { allowance, at };
    if (allowance < deps.alertBelow && (alertedAt === undefined || at - alertedAt >= ALERT_EVERY_MS)) {
      alertedAt = at;
      deps.alert("buyback-allowance-low", {
        network: deps.network,
        account: deps.account,
        allowance: usdcWords(allowance),
        alertBelow: usdcWords(deps.alertBelow),
      });
    }
    return allowance;
  }

  async function current(): Promise<bigint | undefined> {
    if (last && deps.now() - last.at < FRESH_MS) return last.allowance;
    reading ??= read().finally(() => {
      reading = undefined;
    });
    return reading;
  }

  return {
    current,
    /** A sale at `price` cannot be paid now: it is not offered, and not built or handed out. */
    async pauses(price: bigint): Promise<boolean> {
      const allowance = await current();
      return allowance !== undefined && price > allowance;
    },
  };
}

export type SaleAllowance = ReturnType<typeof saleAllowance>;
/** What a route or a builder is handed: the pause rule alone. */
export type SalePaused = SaleAllowance["pauses"];
