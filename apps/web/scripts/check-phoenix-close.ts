// Ticket 69: builds a Player's Phoenix close (reduce-only Flight order) and withdraw for a throwaway wallet against live
// mainnet data, with the app's `phoenixCloseInstructions` / `phoenixWithdrawInstructions` and with Rise's own client, and
// prints PASS when every instruction after the compute limit matches byte for byte. Nothing is signed or sent.
//   pnpm exec tsx scripts/check-phoenix-close.ts
// With SIM_WALLET=<a wallet on Phoenix> it also asks a mainnet node to simulate, without signatures, the app's close of that
// wallet's position in MARKET (default SOL) when it holds one, and the withdraw of its free USDC when it has some.
import {
  type Authority,
  baseLots,
  createPhoenixClient,
  getPlaceMarketOrderDecoder,
  OrderFlags,
  type Symbol as PhoenixSymbol,
  quoteLots,
  SelfTradeBehavior,
  Side,
  ticks,
} from "@ellipsis-labs/rise";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { MarketKey } from "../src/lib/markets";
import {
  KASOR_BUILDER_AUTHORITY,
  PHOENIX_API,
  parsePhoenixExchange,
  parsePhoenixMarkPrice,
  phoenixCollateral,
  phoenixPosition,
} from "../src/lib/phoenix";
import { phoenixCloseInstructions, phoenixWithdrawInstructions } from "../src/lib/phoenixClose";

const RPC = process.env.MAINNET_RPC ?? "https://api.mainnet-beta.solana.com";
const USDC = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const market = (process.env.MARKET ?? "SOL") as MarketKey;
const json = async (path: string) => (await fetch(`${PHOENIX_API}${path}`)).json();

const wallet = (await generateKeyPairSigner()).address;
const exchange = parsePhoenixExchange(await json("/v1/view/exchange"));
const price = parsePhoenixMarkPrice(await json(`/v1/market/${market}/mark-price`));
// Ana's trade: $30 at 3x long, the lots the open would have bought at this price.
const lotsPerUnit = 10n ** BigInt(exchange.markets.find((m) => m.symbol === market)?.baseLotsDecimals ?? 0);
const lots = (90_000_000n * lotsPerUnit) / price;
// Each starts with the compute limit (1.4M units), which Rise leaves to the caller.
const [, close] = await phoenixCloseInstructions(exchange, { wallet, market, side: "long", lots, price });
const [, ...withdraw] = await phoenixWithdrawInstructions(exchange, { wallet, amount: 34_120_000n });
if (!close) throw new Error("no close built");

const packet = getPlaceMarketOrderDecoder().decode(close.data?.slice(8) ?? new Uint8Array());
const client = createPhoenixClient({
  apiUrl: PHOENIX_API,
  exchangeMetadata: { stream: false },
  flight: { builderAuthority: KASOR_BUILDER_AUTHORITY as Authority },
});
await client.exchange.ready();
const theirClose = await client.ixs.placeMarketOrder({
  authority: wallet as Authority,
  symbol: market as PhoenixSymbol,
  orderPacket: {
    side: Side.Ask,
    priceInTicks: ticks(packet.priceInTicks ?? 0n),
    numBaseLots: baseLots(lots),
    numQuoteLots: null,
    minBaseLotsToFill: baseLots(lots),
    minQuoteLotsToFill: quoteLots(0n),
    selfTradeBehavior: SelfTradeBehavior.Abort,
    matchLimit: null,
    clientOrderId: 0n,
    lastValidSlot: null,
    orderFlags: OrderFlags.ReduceOnly,
    cancelExisting: false,
  },
});
const theirWithdraw = await client.ixs.buildWithdrawIxs({
  authority: wallet as Authority,
  traderPdaIndex: 0,
  traderSubaccountIndex: 0,
  amount: 34_120_000n,
});

const shape = (ix: Instruction) =>
  JSON.stringify({
    program: ix.programAddress,
    accounts: (ix.accounts ?? []).map((a) => [a.address, a.role]),
    data: Buffer.from(ix.data ?? []).toString("hex"),
  });
const ours = [close, ...withdraw];
const theirs = [theirClose, ...theirWithdraw.instructions] as Instruction[];
const mismatches = ours.flatMap((ix, i) => {
  const other = theirs[i];
  return other && shape(ix) === shape(other) ? [] : [i];
});
console.log(
  `${market} mark $${Number(price) / 1e6}; close ${lots} lots reduce-only, limit ${packet.priceInTicks} ticks; ` +
    `withdraw $34.12; ${ours.length} instructions ours, ${theirs.length} Rise's`,
);
const built = ours.length === theirs.length && mismatches.length === 0;
console.log(
  built
    ? "PASS: the app's Phoenix close and withdraw match Rise's client, instruction for instruction"
    : `FAIL: instructions ${mismatches.join(", ")} differ`,
);

let simulated = true;
if (process.env.SIM_WALLET) {
  const owner = address(process.env.SIM_WALLET);
  const state = await json(`/v1/trader/state/${owner}`);
  const position = phoenixPosition(state, market);
  const { withdrawable } = phoenixCollateral(state);
  if (position) {
    const ixs = await phoenixCloseInstructions(exchange, {
      wallet: owner,
      market,
      side: position.side,
      lots: position.lots,
      price,
    });
    simulated = (await simulate(owner, ixs, `close of ${position.lots} lots ${position.side}`)) && simulated;
  }
  if (withdrawable > 0n) {
    const ixs = await phoenixWithdrawInstructions(exchange, { wallet: owner, amount: withdrawable });
    simulated = (await simulate(owner, ixs, `withdraw of ${withdrawable} USDC base units`, withdrawable)) && simulated;
  }
  if (!position && withdrawable === 0n) console.log(`SIM: ${owner} holds no ${market} position and no free USDC`);
}
client.dispose();
process.exit(built && simulated ? 0 : 1);

async function rpcCall(method: string, params: unknown[]) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return ((await res.json()) as { result: unknown }).result;
}

/** Simulates without signatures; for a withdraw, checks the wallet's USDC rises by exactly `expected`. */
async function simulate(owner: Address, ixs: Instruction[], what: string, expected?: bigint): Promise<boolean> {
  const { value: hash } = (await rpcCall("getLatestBlockhash", [])) as {
    value: { blockhash: string; lastValidBlockHeight: number };
  };
  const tx = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(owner, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: hash.blockhash as never, lastValidBlockHeight: BigInt(hash.lastValidBlockHeight) },
          m,
        ),
      (m) => appendTransactionMessageInstructions(ixs, m),
    ),
  );
  const [usdc] = await findAssociatedTokenPda({ owner, mint: USDC, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const before = (await rpcCall("getTokenAccountBalance", [usdc])) as { value?: { amount: string } } | null;
  const { value } = (await rpcCall("simulateTransaction", [
    getBase64EncodedWireTransaction(tx),
    {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
      accounts: { encoding: "jsonParsed", addresses: [usdc] },
    },
  ])) as {
    value: {
      err: unknown;
      unitsConsumed?: number;
      accounts?: ({ data: { parsed: { info: { tokenAmount: { amount: string } } } } } | null)[];
    };
  };
  if (value.err) {
    console.log(`SIM FAIL: ${what}: ${JSON.stringify(value.err)}`);
    return false;
  }
  const after = value.accounts?.[0]?.data.parsed.info.tokenAmount.amount;
  const rose = after === undefined ? undefined : BigInt(after) - BigInt(before?.value?.amount ?? "0");
  if (expected !== undefined && rose !== expected) {
    console.log(`SIM FAIL: ${what}: the wallet's USDC rose by ${rose}, not ${expected}`);
    return false;
  }
  console.log(
    `SIM PASS: ${what} for ${owner}, ${value.unitsConsumed} CU${rose === undefined ? "" : `, wallet USDC +${rose}`}`,
  );
  return true;
}

