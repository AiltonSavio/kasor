/**
 * The Player's Phoenix open, built with Phoenix's Rise SDK. Kept apart from `phoenix.ts` because Rise brings about
 * 150 KB gzipped (mostly zod) into the bundle: load it with `await import("./phoenixOpen")` when the Player opens.
 */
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
import { KASOR_BUILDER_AUTHORITY, KASOR_BUILDER_TRADER, type PhoenixExchange } from "./phoenix";

/** The most a market order may fill away from the price the Player saw, as on Jupiter (200 bps). */
const MAX_SLIPPAGE_BPS = 200n;

/**
 * The Player's open on Phoenix, signed by the Player alone: their USDC into Phoenix through Ember, deposited in their
 * main account, then a market order wrapped by Flight with Kasor's builder. The order fills all of its size or nothing,
 * within `MAX_SLIPPAGE_BPS` of `price`. Amounts are USDC base units and USD micro-units.
 */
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
  // A tick in USD micro-units: tickSize quote lots (1e-6 USD each) per base lot, times base lots per unit.
  const tick = BigInt(market.tickSize) * lotsPerUnit;
  const buying = input.side === "long";
  const limit = buying
    ? (input.price * (10_000n + MAX_SLIPPAGE_BPS)) / 10_000n / tick
    : ceilDiv(input.price * (10_000n - MAX_SLIPPAGE_BPS), 10_000n * tick);

  const authority = input.wallet as Authority;
  const traderAccount = await getPhoenixTraderSubaccountAddress({
    authority,
    traderPdaIndex: 0,
    subaccountIndex: 0,
  });
  const [[usdcTokenAccount], [phoenixTokenAccount], emberVault] = await Promise.all([
    findAssociatedTokenPda({
      owner: input.wallet,
      mint: USDC_MINT_ADDRESS,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    }),
    findAssociatedTokenPda({
      owner: input.wallet,
      mint: exchange.canonicalMint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    }),
    getEmberVaultAddress(PHOENIX_PROGRAM_ADDRESS),
  ]);
  const shared = {
    phoenixProgramAddress: PHOENIX_PROGRAM_ADDRESS,
    logAuthorityAddress: PHOENIX_LOG_AUTHORITY_ADDRESS as LogAuthorityAddress,
    globalConfigurationAddress: PHOENIX_GLOBAL_CONFIGURATION_ADDRESS as GlobalConfigurationAddress,
    globalTraderIndex: exchange.globalTraderIndex as GlobalTraderIndexAddressArray,
    activeTraderBuffer: exchange.activeTraderBuffer as ActiveTraderBufferAddressArray,
  };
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
  const order = buildPlaceMarketOrderIxResolved({
    exchange: { ...shared, perpAssetMap: exchange.perpAssetMap as PerpAssetMapAddress },
    market: {
      marketAddress: market.marketPubkey as MarketAddress,
      splineCollection: market.splinePubkey as SplineCollectionAddress,
    },
    trader: { authority, traderAccount },
    orderPacket: {
      side: buying ? PhoenixSide.Bid : PhoenixSide.Ask,
      priceInTicks: ticks(limit),
      numBaseLots: baseLots(lots),
      numQuoteLots: null,
      minBaseLotsToFill: baseLots(lots),
      minQuoteLotsToFill: quoteLots(0n),
      selfTradeBehavior: SelfTradeBehavior.Abort,
      matchLimit: null,
      clientOrderId: 0n,
      lastValidSlot: null,
      orderFlags: OrderFlags.None,
      cancelExisting: false,
    },
  });
  const routed = await flight.buildProxyInstructionIx({
    phoenixProgramAddress: PHOENIX_PROGRAM_ADDRESS,
    builderAuthority: KASOR_BUILDER_AUTHORITY as Authority,
    builderTraderAccount: KASOR_BUILDER_TRADER as TraderAddress,
    traderWallet: authority,
    innerInstruction: order,
  });
  return [...deposit.instructions, routed] as Instruction[];
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
