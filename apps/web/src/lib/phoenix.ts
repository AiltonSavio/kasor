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
import { AccountRole, type Address, address, type Instruction } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { Side } from "./borrow";
import type { MarketKey } from "./markets";

/**
 * Phoenix Perps, the mainnet perps Venue (ticket 41's decision). The Player's trades go in their main Phoenix account
 * (portfolio 0, sub-account 0), read through Phoenix's public API (`GET /v1/trader/state/{wallet}`, CORS `*`).
 */
export const PHOENIX_API = "https://perp-api.phoenix.trade";

/**
 * missing: Phoenix has never seen the wallet; onboarding creates its account and the Player pays the rent.
 * registered: the account exists but cannot deposit yet; only Phoenix's enabling step is needed, no rent.
 * activated: the wallet already trades on Phoenix; nothing to do.
 */
export type PhoenixAccountStatus = "missing" | "registered" | "activated";

/** The trader capability that lets an account deposit collateral; Phoenix's onboarding is what turns it on. */
const CAN_DEPOSIT = 1 << 4;

type TraderStateAnswer = { snapshot?: { capabilities?: { flags?: unknown; state?: unknown } } };

export function phoenixAccountStatus(body: unknown): PhoenixAccountStatus {
  const capabilities = (body as TraderStateAnswer)?.snapshot?.capabilities;
  if (typeof capabilities?.flags !== "number" || typeof capabilities.state !== "string") {
    throw new Error("Phoenix returned no trader state");
  }
  if (capabilities.state === "uninitialized") return "missing";
  return (capabilities.flags & CAN_DEPOSIT) === CAN_DEPOSIT ? "activated" : "registered";
}

/** The smallest account Phoenix allows (32 to 128 positions); the rent grows with it, and the Player pays it. */
const MAX_POSITIONS = 32;

/** Body of `POST /v1/exchange/build-register-ixs`: the Player's own account, the Player paying its rent and the fee. */
export function phoenixRegisterRequest(wallet: Address) {
  return { traderAuthority: wallet, txFeePayer: wallet, maxPositions: MAX_POSITIONS };
}

type RegisterAnswer = {
  txFeePayer?: unknown;
  instructions?: {
    programId: string;
    keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
    data: number[];
  }[];
};

const roleOf = (key: { isSigner: boolean; isWritable: boolean }): AccountRole =>
  key.isSigner
    ? key.isWritable
      ? AccountRole.WRITABLE_SIGNER
      : AccountRole.READONLY_SIGNER
    : key.isWritable
      ? AccountRole.WRITABLE
      : AccountRole.READONLY;

/**
 * Phoenix's register instructions for the Player's wallet: `register_trader`, which the Player pays for, then
 * `set_trader_capabilities_delegated`, which Phoenix's onboarder co-signs when the transaction goes back through
 * `send-register-ixs`. Refused when the answer is for another wallet or would make any other signer pay.
 */
export function phoenixOnboardingInstructions(body: unknown, wallet: Address): Instruction[] {
  const answer = body as RegisterAnswer;
  if (!Array.isArray(answer?.instructions) || answer.instructions.length === 0) {
    throw new Error("Phoenix returned no onboarding instructions");
  }
  if (answer.txFeePayer !== wallet) throw new Error("Phoenix's onboarding answer is for another wallet");
  for (const ix of answer.instructions) {
    for (const key of ix.keys) {
      if (key.isSigner && key.isWritable && key.pubkey !== wallet) {
        throw new Error("Phoenix's onboarding would charge a wallet other than the Player's");
      }
    }
  }
  return answer.instructions.map((ix) => ({
    programAddress: address(ix.programId),
    accounts: ix.keys.map((key) => ({ address: address(key.pubkey), role: roleOf(key) })),
    data: Uint8Array.from(ix.data),
  }));
}

/** Body of `POST /v1/exchange/send-register-ixs`: the Player-signed transaction, which Phoenix co-signs and submits. */
export function phoenixSendRegisterRequest(signedTransactionBase64: string, wallet: Address) {
  return {
    transaction: signedTransactionBase64,
    ...phoenixRegisterRequest(wallet),
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
  };
}

/** Kasor's Flight builder: its fee (10 bps, Flight's cap) is paid into its trader account in the fill's transaction. */
export const KASOR_BUILDER_AUTHORITY = address("FQJZuGgzKtUxRsKJns9KcPy4nGvkAJwL6XF5P6TDhgTc");
export const KASOR_BUILDER_TRADER = address("K81hwLWoNv9vJNTeDFWeexwnhgMiQhQaohWeN6Xk4KT");

/** The most a market order may fill away from the price the Player saw, as on Jupiter (200 bps). */
const MAX_SLIPPAGE_BPS = 200n;

export type PhoenixMarket = {
  symbol: string;
  marketPubkey: Address;
  splinePubkey: Address;
  /** Quote lots (1e-6 USD) per base lot per tick. */
  tickSize: number;
  baseLotsDecimals: number;
};

export type PhoenixExchange = {
  canonicalMint: Address;
  globalVault: Address;
  perpAssetMap: Address;
  globalTraderIndex: Address[];
  activeTraderBuffer: Address[];
  markets: PhoenixMarket[];
};

type ExchangeAnswer = {
  keys?: Record<string, unknown>;
  markets?: Record<string, unknown>[];
};

const addressList = (value: unknown): Address[] =>
  Array.isArray(value) && value.length > 0 ? value.map((a) => address(String(a))) : [];

/** The accounts a deposit and an order need, from `GET /v1/view/exchange`. */
export function parsePhoenixExchange(body: unknown): PhoenixExchange {
  const { keys, markets } = (body ?? {}) as ExchangeAnswer;
  const globalTraderIndex = addressList(keys?.globalTraderIndex);
  const activeTraderBuffer = addressList(keys?.activeTraderBuffer);
  if (!keys || !Array.isArray(markets) || !globalTraderIndex.length || !activeTraderBuffer.length) {
    throw new Error("Phoenix returned no exchange accounts");
  }
  return {
    canonicalMint: address(String(keys.canonicalMint)),
    globalVault: address(String(keys.globalVault)),
    perpAssetMap: address(String(keys.perpAssetMap)),
    globalTraderIndex,
    activeTraderBuffer,
    markets: markets.map((m) => ({
      symbol: String(m.symbol),
      marketPubkey: address(String(m.marketPubkey)),
      splinePubkey: address(String(m.splinePubkey)),
      tickSize: Number(m.tickSize),
      baseLotsDecimals: Number(m.baseLotsDecimals),
    })),
  };
}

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

/** The Player's position in one market of their main Phoenix account. Amounts in USDC base units and USD micro-units. */
export type PhoenixPosition = {
  side: Side;
  lots: bigint;
  /** Size in USD at entry. */
  size: bigint;
  entry: bigint;
  /** Phoenix's own liquidation price for it; undefined when the account's collateral means it has none. */
  liquidation: bigint | undefined;
};

type MarginValue = { value?: unknown; decimals?: unknown };
type SubaccountAnswer = {
  subaccountIndex?: unknown;
  positions?: {
    symbol?: unknown;
    basePositionLots?: unknown;
    entryPriceUsd?: unknown;
    virtualQuotePositionLots?: unknown;
  }[];
  margin?: { positions?: Record<string, { liquidationPrice?: MarginValue }> };
};

/** "72.07" to 72_070_000n, exactly. */
function microUsd(decimal: string): bigint {
  const [whole = "0", fraction = ""] = decimal.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.slice(0, 6).padEnd(6, "0"));
}

/** The position in `market`, from `GET /v1/trader/state/{wallet}`; undefined when the account holds none there. */
export function phoenixPosition(body: unknown, market: MarketKey): PhoenixPosition | undefined {
  phoenixAccountStatus(body);
  const subaccounts = (body as { snapshot: { subaccounts?: SubaccountAnswer[] } }).snapshot.subaccounts ?? [];
  const main = subaccounts.find((s) => s.subaccountIndex === 0);
  const held = main?.positions?.find((p) => p.symbol === market);
  if (!held) return undefined;
  const lots = BigInt(String(held.basePositionLots));
  if (lots === 0n) return undefined;
  const liquidation = main?.margin?.positions?.[market]?.liquidationPrice;
  const value = Number(liquidation?.value);
  const decimals = Number(liquidation?.decimals);
  return {
    side: lots > 0n ? "long" : "short",
    lots: lots > 0n ? lots : -lots,
    size: BigInt(String(held.virtualQuotePositionLots)) * (lots > 0n ? -1n : 1n),
    entry: microUsd(String(held.entryPriceUsd)),
    liquidation:
      Number.isInteger(value) && value > 0 && Number.isInteger(decimals) && decimals <= 6
        ? BigInt(value) * 10n ** BigInt(6 - decimals)
        : undefined,
  };
}
