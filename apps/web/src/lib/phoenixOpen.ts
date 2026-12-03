import {
  type ActiveTraderBufferAddressArray,
  type Authority,
  baseLots,
  buildDepositIxsResolved,
  buildPlaceMarketOrderIxResolved,
  EMBER_STATE_ADDRESS,
  type EmberStateAddress,
  flight,
  type GlobalConfigurationAddress,
  type GlobalTraderIndexAddressArray,
  type GlobalVaultAddress,
  getEmberVaultAddress,
  getPhoenixTraderSubaccountAddress,
  type LogAuthorityAddress,
  type MarketAddress,
  type MintAddress,
  OrderFlags,
  type PerpAssetMapAddress,
  PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
  PHOENIX_LOG_AUTHORITY_ADDRESS,
  PHOENIX_PROGRAM_ADDRESS,
  Side as PhoenixSide,
  quoteLots,
  SelfTradeBehavior,
  type SplineCollectionAddress,
  type TokenAccountAddress,
  type TraderAddress,
  ticks,
  USDC_MINT_ADDRESS,
} from "@ellipsis-labs/rise";
import type { Address, Instruction } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { Side } from "./borrow";
import type { MarketKey } from "./markets";
import {
  KASOR_BUILDER_AUTHORITY,
  KASOR_BUILDER_TRADER,
  type PhoenixExchange,
  type PhoenixMarket,
} from "./phoenix";

const MAX_SLIPPAGE_BPS = 200n;

export async function phoenixOpenInstructions(
  exchange: PhoenixExchange,
  input: {
    wallet: Address;
    market: MarketKey;
    side: Side;
    leverage: number;
    principal: bigint;
    price: bigint;
  },
): Promise<Instruction[]> {
  const market = exchange.markets.find((m) => m.symbol === input.market);
  if (!market) throw new Error(`Phoenix lists no ${input.market} market`);
  const lotsPerUnit = 10n ** BigInt(market.baseLotsDecimals);
  const lots = (input.principal * BigInt(input.leverage) * lotsPerUnit) / input.price;
  if (lots < 1n) {
    throw new Error(`Phoenix's smallest ${input.market} order is ${1 / Number(lotsPerUnit)} ${input.market}`);
  }
  const buying = input.side === "long";
  const authority = input.wallet as Authority;
  const traderAccount = await mainTraderAccount(authority);
  const [[usdcTokenAccount], [phoenixTokenAccount], emberVault] = await tokenAccounts(exchange, input.wallet);
  const shared = sharedAccounts(exchange);
  const deposit = buildDepositIxsResolved({
    exchange: {
      ...shared,
      canonicalMint: exchange.canonicalMint as MintAddress,
      usdcMint: USDC_MINT_ADDRESS,
      globalVault: exchange.globalVault as GlobalVaultAddress,
      emberState: EMBER_STATE_ADDRESS as EmberStateAddress,
      emberVault,
    },
    trader: {
      authority,
      traderAccount,
      usdcTokenAccount: usdcTokenAccount as TokenAccountAddress,
      phoenixTokenAccount: phoenixTokenAccount as TokenAccountAddress,
    },
    amount: input.principal,
  });
  const order = await flightMarketOrder(exchange, {
    market,
    authority,
    traderAccount,
    buying,
    lots,
    limit: limitTicks(buying, input.price, market),
    orderFlags: OrderFlags.None,
  });
  return [...deposit.instructions, order] as Instruction[];
}

export const mainTraderAccount = (authority: Authority) =>
  getPhoenixTraderSubaccountAddress({ authority, traderPdaIndex: 0, subaccountIndex: 0 });

export const tokenAccounts = (exchange: PhoenixExchange, wallet: Address) =>
  Promise.all([
    findAssociatedTokenPda({ owner: wallet, mint: USDC_MINT_ADDRESS, tokenProgram: TOKEN_PROGRAM_ADDRESS }),
    findAssociatedTokenPda({
      owner: wallet,
      mint: exchange.canonicalMint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    }),
    getEmberVaultAddress(PHOENIX_PROGRAM_ADDRESS),
  ]);

export const sharedAccounts = (exchange: PhoenixExchange) => ({
  phoenixProgramAddress: PHOENIX_PROGRAM_ADDRESS,
  logAuthorityAddress: PHOENIX_LOG_AUTHORITY_ADDRESS as LogAuthorityAddress,
  globalConfigurationAddress: PHOENIX_GLOBAL_CONFIGURATION_ADDRESS as GlobalConfigurationAddress,
  globalTraderIndex: exchange.globalTraderIndex as GlobalTraderIndexAddressArray,
  activeTraderBuffer: exchange.activeTraderBuffer as ActiveTraderBufferAddressArray,
});

export function limitTicks(buying: boolean, price: bigint, market: PhoenixMarket): bigint {
  const tick = BigInt(market.tickSize) * 10n ** BigInt(market.baseLotsDecimals);
  return buying
    ? (price * (10_000n + MAX_SLIPPAGE_BPS)) / 10_000n / tick
    : ceilDiv(price * (10_000n - MAX_SLIPPAGE_BPS), 10_000n * tick);
}

export function flightMarketOrder(
  exchange: PhoenixExchange,
  input: {
    market: PhoenixMarket;
    authority: Authority;
    traderAccount: TraderAddress;
    buying: boolean;
    lots: bigint;
    limit: bigint;
    orderFlags: OrderFlags;
  },
): Promise<Instruction> {
  const order = buildPlaceMarketOrderIxResolved({
    exchange: { ...sharedAccounts(exchange), perpAssetMap: exchange.perpAssetMap as PerpAssetMapAddress },
    market: {
      marketAddress: input.market.marketPubkey as MarketAddress,
      splineCollection: input.market.splinePubkey as SplineCollectionAddress,
    },
    trader: { authority: input.authority, traderAccount: input.traderAccount },
    orderPacket: {
      side: input.buying ? PhoenixSide.Bid : PhoenixSide.Ask,
      priceInTicks: ticks(input.limit),
      numBaseLots: baseLots(input.lots),
      numQuoteLots: null,
      minBaseLotsToFill: baseLots(input.lots),
      minQuoteLotsToFill: quoteLots(0n),
      selfTradeBehavior: SelfTradeBehavior.Abort,
      matchLimit: null,
      clientOrderId: 0n,
      lastValidSlot: null,
      orderFlags: input.orderFlags,
      cancelExisting: false,
    },
  });
  return flight.buildProxyInstructionIx({
    phoenixProgramAddress: PHOENIX_PROGRAM_ADDRESS,
    builderAuthority: KASOR_BUILDER_AUTHORITY as Authority,
    builderTraderAccount: KASOR_BUILDER_TRADER as TraderAddress,
    traderWallet: input.authority,
    innerInstruction: order,
  }) as Promise<Instruction>;
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
