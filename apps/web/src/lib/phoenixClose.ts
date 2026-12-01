/**
 * The Player's close on Phoenix and the withdraw that brings the USDC back, built with Rise like the open (load it with
 * `await import("./phoenixClose")`). Two transactions: the withdraw's amount is only known once the close has filled.
 */
import {
  type Authority,
  buildWithdrawIxsResolved,
  EMBER_STATE_ADDRESS,
  type EmberStateAddress,
  type GlobalVaultAddress,
  type MintAddress,
  OrderFlags,
  type PerpAssetMapAddress,
  type TokenAccountAddress,
  USDC_MINT_ADDRESS,
  type WithdrawQueueAddress,
} from "@ellipsis-labs/rise";
import { type Address, address, type Instruction } from "@solana/kit";
import type { Side } from "./borrow";
import type { MarketKey } from "./markets";
import type { PhoenixExchange } from "./phoenix";
import {
  flightMarketOrder,
  limitTicks,
  mainTraderAccount,
  sharedAccounts,
  tokenAccounts,
} from "./phoenixOpen";

/**
 * Closes the Player's position in `market`: a reduce-only market order on the other side for all its `lots`, all or nothing,
 * within the open's slippage of `price`, through Flight with Kasor's builder. Reduce-only, so it can never open a position.
 */
export async function phoenixCloseInstructions(
  exchange: PhoenixExchange,
  input: { wallet: Address; market: MarketKey; side: Side; lots: bigint; price: bigint },
): Promise<Instruction[]> {
  const market = exchange.markets.find((m) => m.symbol === input.market);
  if (!market) throw new Error(`Phoenix lists no ${input.market} market`);
  const authority = input.wallet as Authority;
  const buying = input.side === "short";
  return [
    MOST_COMPUTE,
    await flightMarketOrder(exchange, {
      market,
      authority,
      traderAccount: await mainTraderAccount(authority),
      buying,
      lots: input.lots,
      limit: limitTicks(buying, input.price, market),
      orderFlags: OrderFlags.ReduceOnly,
    }),
  ];
}

/** Takes `amount` (USDC base units) out of the Player's main Phoenix account and back to USDC in their wallet, through Ember. */
export async function phoenixWithdrawInstructions(
  exchange: PhoenixExchange,
  input: { wallet: Address; amount: bigint },
): Promise<Instruction[]> {
  const authority = input.wallet as Authority;
  const [[usdcTokenAccount], [phoenixTokenAccount], emberVault] = await tokenAccounts(exchange, input.wallet);
  const withdraw = buildWithdrawIxsResolved({
    exchange: {
      ...sharedAccounts(exchange),
      canonicalMint: exchange.canonicalMint as MintAddress,
      usdcMint: USDC_MINT_ADDRESS,
      perpAssetMap: exchange.perpAssetMap as PerpAssetMapAddress,
      globalVault: exchange.globalVault as GlobalVaultAddress,
      withdrawQueue: exchange.withdrawQueue as WithdrawQueueAddress,
      emberState: EMBER_STATE_ADDRESS as EmberStateAddress,
      emberVault,
    },
    trader: {
      authority,
      traderAccount: await mainTraderAccount(authority),
      usdcTokenAccount: usdcTokenAccount as TokenAccountAddress,
      phoenixTokenAccount: phoenixTokenAccount as TokenAccountAddress,
    },
    amount: input.amount,
  });
  return [MOST_COMPUTE, ...(withdraw.instructions as Instruction[])];
}

/**
 * Solana's most compute for one transaction (1.4M units). Phoenix checks the whole cross-margined account on each close and
 * withdraw: on mainnet (2026-12-01) closing 1 lot in an account with about 90 positions took 1,260,246 units, past the 200,000
 * a transaction gets by default. Without a priority price the limit costs nothing.
 */
const MOST_COMPUTE: Instruction = {
  programAddress: address("ComputeBudget111111111111111111111111111111"),
  accounts: [],
  data: new Uint8Array([2, 0xc0, 0x5c, 0x15, 0x00]),
};
