import {
  decodePmMarket,
  findPmFeeAccounts,
  findPmPlayerAccounts,
  PM_AMM_PROGRAM_ADDRESS,
  type PmMarket,
  type PmSide,
  pmMarketTableAddresses,
} from "@kasor/sdk";
import { type Address, address } from "@solana/kit";
import { getAddressLookupTableDecoder } from "@solana-program/address-lookup-table";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { Chain } from "./chain";
import { U64_MAX } from "./pnft-table";

const ALT_PROGRAM = address("AddressLookupTab1e1111111111111111111111111");
const DEFAULT_GROUP = "11111111111111111111111111111111";

export type SwapRequest = { market: Address; side: PmSide; minOutput: bigint };

export type PmSettings = { creator: Address; table: Address };

export type SwapRefusal = {
  reason: "swap-market-invalid" | "swap-market-closed" | "swap-unavailable";
  message: string;
};

export type SwapPlan = {
  market: PmMarket;
  side: PmSide;
  minOutput: bigint;
  table: { address: Address; addresses: Address[] };
  create: { yes: boolean; no: boolean };
};

const UNAVAILABLE =
  "This bet cannot be placed in the same approval as the borrow right now, so nothing is borrowed for it. Pick another market.";

export function parseSwap(raw: unknown): SwapRequest | undefined | { error: string } {
  if (raw === undefined) return undefined;
  const swap = raw as { market?: unknown; side?: unknown; minOutput?: unknown } | null;
  if (!swap || typeof swap !== "object") return { error: "swap is not an object" };
  let market: Address;
  try {
    market = address(String(swap.market));
  } catch {
    return { error: "swap.market is not an address" };
  }
  if (swap.side !== "yes" && swap.side !== "no") return { error: "swap.side is neither yes nor no" };
  const min = swap.minOutput;
  const minOutput =
    typeof min === "bigint" ? min : typeof min === "string" && /^\d{1,20}$/.test(min) ? BigInt(min) : -1n;
  if (minOutput <= 0n || minOutput > U64_MAX)
    return { error: "swap.minOutput is not a whole number from 1 to 2^64 - 1" };
  return { market, side: swap.side, minOutput };
}

export async function planSwap(
  chain: Chain,
  settings: PmSettings | undefined,
  input: { swap: SwapRequest; player: Address; usdcMint: Address; now: bigint },
): Promise<SwapPlan | SwapRefusal> {
  if (!settings) return { reason: "swap-unavailable", message: UNAVAILABLE };
  const { swap, player, usdcMint, now } = input;
  const account = await chain.getAccount(swap.market);
  const notOurs: SwapRefusal = { reason: "swap-market-invalid", message: "This is not a Kasor market." };
  if (!account || account.owner !== PM_AMM_PROGRAM_ADDRESS) return notOurs;
  let market: PmMarket;
  try {
    market = decodePmMarket(swap.market, account.data);
  } catch {
    return notOurs;
  }
  if (
    market.authority !== settings.creator ||
    market.group !== DEFAULT_GROUP ||
    market.collateralMint !== usdcMint
  )
    return notOurs;
  if (
    market.resolved ||
    market.winningSide !== 0 ||
    now < market.startTs ||
    now >= market.endTs ||
    market.liquidity === 0n
  )
    return { reason: "swap-market-closed", message: "This market is not taking bets now. Pick another." };
  if (market.authority === player) return { reason: "swap-unavailable", message: UNAVAILABLE };

  const [{ dao, creator }, { yes, no }] = await Promise.all([
    findPmFeeAccounts(market),
    findPmPlayerAccounts(player, market),
  ]);
  const [daoAccount, creatorAccount, yesAccount, noAccount, tableAccount] = await Promise.all([
    chain.getAccount(dao),
    chain.getAccount(creator),
    chain.getAccount(yes),
    chain.getAccount(no),
    chain.getAccount(settings.table, { finalized: true }),
  ]);
  if (daoAccount?.owner !== TOKEN_PROGRAM_ADDRESS || creatorAccount?.owner !== TOKEN_PROGRAM_ADDRESS)
    return { reason: "swap-unavailable", message: UNAVAILABLE };
  if (!tableAccount || tableAccount.owner !== ALT_PROGRAM)
    return { reason: "swap-unavailable", message: UNAVAILABLE };
  let addresses: Address[];
  try {
    const table = getAddressLookupTableDecoder().decode(tableAccount.data);
    if (table.deactivationSlot !== U64_MAX) return { reason: "swap-unavailable", message: UNAVAILABLE };
    addresses = table.addresses;
  } catch {
    return { reason: "swap-unavailable", message: UNAVAILABLE };
  }
  const needed = await pmMarketTableAddresses(market);
  if (!needed.every((a) => addresses.includes(a)))
    return { reason: "swap-unavailable", message: UNAVAILABLE };
  return {
    market,
    side: swap.side,
    minOutput: swap.minOutput,
    table: { address: settings.table, addresses },
    create: { yes: !yesAccount, no: !noAccount },
  };
}

export async function marketTableAdditions(market: PmMarket, held: readonly Address[]): Promise<Address[]> {
  const additions = (await pmMarketTableAddresses(market)).filter((a) => !held.includes(a));
  if (held.length + additions.length > TABLE_CAPACITY) {
    throw new Error(
      `the market table is full (${held.length} of ${TABLE_CAPACITY} addresses): create a new one, set PM_LOOKUP_TABLE to it and add the markets still open; bets on markets only in the old table are refused until they are added`,
    );
  }
  return additions;
}

const TABLE_CAPACITY = 256;
