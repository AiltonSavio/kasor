import {
  AccountRole,
  type Address,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Instruction,
} from "@solana/kit";
import type { Side } from "./borrow";
import type { MarketKey } from "./markets";

export const PHOENIX_API = "https://perp-api.phoenix.trade";
export const PHOENIX_PROGRAM = address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");

export type PhoenixAccountStatus = "missing" | "registered" | "activated";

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

const MAX_POSITIONS = 32;

export function phoenixRegisterRequest(wallet: Address) {
  return { traderAuthority: wallet, txFeePayer: wallet, maxPositions: MAX_POSITIONS };
}

type RegisterAnswer = {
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

export async function phoenixTraderAccount(wallet: Address): Promise<Address> {
  const [account] = await getProgramDerivedAddress({
    programAddress: PHOENIX_PROGRAM,
    seeds: ["trader", getAddressEncoder().encode(wallet), new Uint8Array([0]), new Uint8Array([0])],
  });
  return account;
}

const REGISTER_TRADER = [75, 243, 224, 167, 1, 5, 51, 32];
const SET_TRADER_CAPABILITIES_DELEGATED = [207, 170, 17, 21, 53, 35, 88, 151];
const startsWith = (data: number[], prefix: number[]) => prefix.every((b, i) => data[i] === b);
const u32 = (data: number[], at: number) =>
  (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8) | ((data[at + 2] ?? 0) << 16) | ((data[at + 3] ?? 0) << 24);

export async function phoenixOnboardingInstructions(body: unknown, wallet: Address): Promise<Instruction[]> {
  const answer = body as RegisterAnswer;
  if (!Array.isArray(answer?.instructions) || answer.instructions.length === 0) {
    throw new Error("Phoenix returned no onboarding instructions");
  }
  const account = await phoenixTraderAccount(wallet);
  const [first, second, ...extra] = answer.instructions;
  const register = second ? first : undefined;
  const enable = second ?? first;
  const key = (ix: typeof register, i: number) => ix?.keys[i];
  const registerIsTheirs =
    register === undefined ||
    (register.programId === PHOENIX_PROGRAM &&
      startsWith(register.data, REGISTER_TRADER) &&
      key(register, 3)?.pubkey === wallet &&
      key(register, 3)?.isSigner === true &&
      key(register, 4)?.pubkey === wallet &&
      key(register, 5)?.pubkey === account &&
      u32(register.data, 8) === MAX_POSITIONS &&
      register.data[16] === 0 &&
      register.data[17] === 0 &&
      register.data.length === 18);
  const enableIsTheirs =
    enable?.programId === PHOENIX_PROGRAM &&
    startsWith(enable.data, SET_TRADER_CAPABILITIES_DELEGATED) &&
    key(enable, 3)?.isSigner === true &&
    key(enable, 3)?.isWritable === false &&
    key(enable, 3)?.pubkey !== wallet &&
    key(enable, 5)?.pubkey === account;
  const onlyThePlayerPays = answer.instructions.every((ix) =>
    ix.keys.every((k) => !(k.isSigner && k.isWritable) || k.pubkey === wallet),
  );
  if (!registerIsTheirs || !enableIsTheirs || extra.length > 0 || !onlyThePlayerPays) {
    throw new Error("Phoenix's onboarding answer is not the Player's own account");
  }
  return answer.instructions.map((ix) => ({
    programAddress: address(ix.programId),
    accounts: ix.keys.map((k) => ({ address: address(k.pubkey), role: roleOf(k) })),
    data: Uint8Array.from(ix.data),
  }));
}

export function phoenixSendRegisterRequest(signedTransactionBase64: string, wallet: Address) {
  return {
    transaction: signedTransactionBase64,
    ...phoenixRegisterRequest(wallet),
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
  };
}

export const KASOR_BUILDER_AUTHORITY = address("FQJZuGgzKtUxRsKJns9KcPy4nGvkAJwL6XF5P6TDhgTc");
export const KASOR_BUILDER_TRADER = address("K81hwLWoNv9vJNTeDFWeexwnhgMiQhQaohWeN6Xk4KT");

export type PhoenixMarket = {
  symbol: string;
  marketPubkey: Address;
  splinePubkey: Address;
  tickSize: number;
  baseLotsDecimals: number;
};

export type PhoenixExchange = {
  canonicalMint: Address;
  globalVault: Address;
  perpAssetMap: Address;
  withdrawQueue: Address;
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
    withdrawQueue: address(String(keys.withdrawQueue)),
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

export type PhoenixPosition = {
  side: Side;
  lots: bigint;
  size: bigint;
  entry: bigint;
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

function microUsd(decimal: string): bigint {
  const [whole = "0", fraction = ""] = decimal.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.slice(0, 6).padEnd(6, "0"));
}

export function phoenixPosition(body: unknown, market: MarketKey): PhoenixPosition | undefined {
  phoenixAccountStatus(body);
  const subaccounts = (body as { snapshot: { subaccounts?: SubaccountAnswer[] } }).snapshot.subaccounts ?? [];
  const main = subaccounts.find((s) => s.subaccountIndex === 0);
  const held = main?.positions?.find((p) => p.symbol === market);
  if (!held) return undefined;
  const lots = BigInt(String(held.basePositionLots));
  if (lots === 0n) return undefined;
  const side: Side = lots > 0n ? "long" : "short";
  const liquidation = main?.margin?.positions?.[market]?.liquidationPrice;
  return {
    side,
    lots: lots > 0n ? lots : -lots,
    size: BigInt(String(held.virtualQuotePositionLots)) * (lots > 0n ? -1n : 1n),
    entry: microUsd(String(held.entryPriceUsd)),
    liquidation: liquidationMicro(liquidation, side),
  };
}

function liquidationMicro(price: MarginValue | undefined, side: Side): bigint | undefined {
  const value = Number(price?.value);
  const decimals = Number(price?.decimals);
  if (!Number.isSafeInteger(value) || value <= 0 || !Number.isInteger(decimals) || decimals < 0)
    return undefined;
  if (decimals <= 6) return BigInt(value) * 10n ** BigInt(6 - decimals);
  const scale = 10n ** BigInt(decimals - 6);
  const down = BigInt(value) / scale;
  return side === "long" && down * scale !== BigInt(value) ? down + 1n : down;
}

type MainAnswer = {
  collateral?: unknown;
  margin?: { withdrawableQuoteCollateral?: MarginValue };
};

export function phoenixCollateral(body: unknown): { collateral: bigint; withdrawable: bigint } {
  phoenixAccountStatus(body);
  const subaccounts = (body as { snapshot: { subaccounts?: (SubaccountAnswer & MainAnswer)[] } }).snapshot
    .subaccounts;
  const main = subaccounts?.find((s) => s.subaccountIndex === 0);
  if (!main) return { collateral: 0n, withdrawable: 0n };
  const withdrawable = Number(main.margin?.withdrawableQuoteCollateral?.value);
  return {
    collateral: BigInt(String(main.collateral ?? 0)),
    withdrawable: Number.isSafeInteger(withdrawable) && withdrawable > 0 ? BigInt(withdrawable) : 0n,
  };
}

export function phoenixShare(body: unknown, collateralBefore: bigint): bigint {
  const { collateral, withdrawable } = phoenixCollateral(body);
  const share = collateral - collateralBefore;
  if (share <= 0n) return 0n;
  if (share > withdrawable) return withdrawable;
  return share;
}

export type PhoenixFill = { signature: string; price: bigint; liquidated: boolean; at: number };

type FillAnswer = {
  marketSymbol?: unknown;
  subaccountIndex?: unknown;
  signature?: unknown;
  timestamp?: unknown;
  price?: unknown;
  baseLotsAfter?: unknown;
  tradeType?: unknown;
};

export function phoenixLastFill(body: unknown, market: MarketKey, after = 0): PhoenixFill | undefined {
  const fills = (body as { data?: FillAnswer[] })?.data;
  if (!Array.isArray(fills)) return undefined;
  const last = fills.find(
    (f) => f.marketSymbol === market && f.subaccountIndex === 0 && Number(f.baseLotsAfter) === 0,
  );
  if (!last) return undefined;
  const price = Number(last.price);
  if (!Number.isFinite(price) || price <= 0) return undefined;
  const at = Date.parse(String(last.timestamp));
  if (!(at >= after)) return undefined;
  return {
    signature: String(last.signature),
    // Phoenix writes prices as floats ("71.60000000000001"): rounded to the micro-dollar.
    price: BigInt(Math.round(price * 1_000_000)),
    // "adl" (auto-deleveraging) closes a position in profit: not a liquidation.
    liquidated: last.tradeType === "liquidation",
    at,
  };
}

export function parsePhoenixMarkPrice(body: unknown): bigint {
  const price = (body as { markPrice?: { price?: unknown } })?.markPrice?.price;
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
    throw new Error("Phoenix returned no mark price");
  }
  return BigInt(Math.round(price * 1_000_000));
}
