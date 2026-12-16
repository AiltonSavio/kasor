//   pnpm exec tsx scripts/check-phoenix-open.ts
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
import { generateKeyPairSigner, type Instruction } from "@solana/kit";
import { MARKET_KEYS, MARKETS } from "../src/lib/markets";
import { KASOR_BUILDER_AUTHORITY, PHOENIX_API, parsePhoenixExchange } from "../src/lib/phoenix";
import { phoenixOpenInstructions } from "../src/lib/phoenixOpen";

const wallet = (await generateKeyPairSigner()).address;
const exchange = parsePhoenixExchange(await (await fetch(`${PHOENIX_API}/v1/view/exchange`)).json());
const lots = MARKET_KEYS.map((m) => [
  m,
  MARKETS[m].lotDecimals,
  exchange.markets.find((x) => x.symbol === m)?.baseLotsDecimals,
]);
const wrongLots = lots.filter(([, ours, theirs]) => ours !== theirs);
console.log(`lot decimals (ours/Phoenix's): ${lots.map(([m, o, t]) => `${m} ${o}/${t}`).join(", ")}`);
if (wrongLots.length > 0) {
  console.log(
    `FAIL: lotDecimals in src/lib/markets.ts differ from Phoenix's for ${wrongLots.map(([m]) => m).join(", ")}`,
  );
  process.exit(1);
}
const mark = (await (await fetch(`${PHOENIX_API}/v1/market/SOL/mark-price`)).json()) as {
  markPrice: { price: number };
};
const price = BigInt(Math.round(mark.markPrice.price * 1e6));
const ours = await phoenixOpenInstructions(exchange, {
  wallet,
  market: "SOL",
  side: "long",
  leverage: 3,
  principal: 30_000_000n,
  price,
});

const ourPacket = ours.at(-1)?.data;
if (!ourPacket) throw new Error("no order built");
const packet = getPlaceMarketOrderDecoder().decode(ourPacket.slice(8));
const client = createPhoenixClient({
  apiUrl: PHOENIX_API,
  exchangeMetadata: { stream: false },
  flight: { builderAuthority: KASOR_BUILDER_AUTHORITY as Authority },
});
await client.exchange.ready();
const deposit = await client.ixs.buildDepositIxs({ authority: wallet as Authority, amount: 30_000_000n });
const order = await client.ixs.placeMarketOrder({
  authority: wallet as Authority,
  symbol: "SOL" as PhoenixSymbol,
  orderPacket: {
    side: Side.Bid,
    priceInTicks: ticks(packet.priceInTicks ?? 0n),
    numBaseLots: baseLots(packet.numBaseLots),
    numQuoteLots: null,
    minBaseLotsToFill: baseLots(packet.minBaseLotsToFill),
    minQuoteLotsToFill: quoteLots(0n),
    selfTradeBehavior: SelfTradeBehavior.Abort,
    matchLimit: null,
    clientOrderId: 0n,
    lastValidSlot: null,
    orderFlags: OrderFlags.None,
    cancelExisting: false,
  },
});
client.dispose();
const theirs = [...deposit.instructions, order] as Instruction[];

const shape = (ix: Instruction) =>
  JSON.stringify({
    program: ix.programAddress,
    accounts: (ix.accounts ?? []).map((a) => [a.address, a.role]),
    data: Buffer.from(ix.data ?? []).toString("hex"),
  });
const mismatches = ours.flatMap((ix, i) => {
  const other = theirs[i];
  return other && shape(ix) === shape(other) ? [] : [i];
});
console.log(
  `SOL mark $${mark.markPrice.price}; order ${packet.numBaseLots} lots, limit ${packet.priceInTicks} ticks; ` +
    `${ours.length} instructions ours, ${theirs.length} Rise's`,
);
if (ours.length !== theirs.length || mismatches.length > 0) {
  console.log(`FAIL: instructions ${mismatches.join(", ")} differ`);
  process.exit(1);
}
console.log("PASS: the app's Phoenix open matches Rise's client, instruction for instruction");
