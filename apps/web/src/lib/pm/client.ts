import type { MarketAccount, PmAmmClient } from "@pm-amm/sdk";
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { ComputeBudgetProgram, Connection, PublicKey, Transaction } from "@solana/web3.js";
import {
  DEV_LOAN,
  eligibleMarket,
  fundingRoute,
  GENESIS,
  MAIN_USDC,
  type Market,
  marketQuote,
  type Network,
  type PmSide,
  PROGRAM,
  qaMarketsOn,
} from "./market";
import sdk from "./sdk.cjs";

const { decodeName, PROTOCOL_DAO, PmAmmClient: Client } = sdk as typeof import("@pm-amm/sdk");

export const nowSeconds = () => Math.floor(Date.now() / 1000);
export async function connect(network: Network, rpc: string) {
  const connection = new Connection(rpc, "confirmed");
  if ((await connection.getGenesisHash()) !== GENESIS[network])
    throw new Error("The wallet network and the market network must match.");
  return Client.readOnly(
    connection,
    new PublicKey(PROGRAM),
    new PublicKey(network === "devnet" ? DEV_LOAN : MAIN_USDC),
  );
}
export function readMarket(key: PublicKey, account: MarketAccount): Market {
  return {
    market: key.toBase58(),
    creator: account.authority.toBase58(),
    title: decodeName(account.name),
    mint: account.collateralMint.toBase58(),
    start: account.startTs.toNumber(),
    end: account.endTs.toNumber(),
    last: account.lastAccrualTs.toNumber(),
    liquidity: i80f48ToNumber(account.lZero),
    yes: i80f48ToNumber(account.reserveYes),
    no: i80f48ToNumber(account.reserveNo),
    winner: account.winningSide,
    seed: account.initialPriceBps ? account.initialPriceBps / 10_000 : 0.5,
  };
}
export type Order = {
  kind: "buy" | "claim";
  market: string;
  side: PmSide;
  owner: string;
  amount: number;
  minimum: number;
};
export const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);
export async function balance(client: PmAmmClient, mint: PublicKey, owner: PublicKey) {
  const info = await client.connection.getAccountInfo(ata(mint, owner));
  if (!info) return 0;
  const n = Number(
    new DataView(info.data.buffer, info.data.byteOffset, info.data.byteLength).getBigUint64(64, true),
  );
  if (!Number.isSafeInteger(n)) throw new Error("This token balance is too large.");
  return n;
}

/** Construct the wallet transaction locally from the verified market and accepted minimum payout. */
export async function orderTransaction(client: PmAmmClient, network: Network, builder: string, order: Order) {
  const signer = new PublicKey(order.owner);
  const market = new PublicKey(order.market);
  const raw = await client.fetchMarket(market);
  if (!raw || raw.authority.toBase58() !== builder || !raw.group.equals(PublicKey.default))
    throw new Error("This is not a Kasor market.");
  const m = readMarket(market, raw);
  const mint = raw.collateralMint;
  const loanMint = new PublicKey(network === "devnet" ? DEV_LOAN : MAIN_USDC);
  fundingRoute(network, loanMint.toBase58(), m.mint);
  if (!Number.isSafeInteger(order.amount) || order.amount <= 0 || !["yes", "no"].includes(order.side))
    throw new Error("Invalid position size or side.");
  if (order.kind !== "buy" && order.kind !== "claim") throw new Error("Unknown market action.");
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1400000 }));
  const ensure = (token: PublicKey, owner: PublicKey) =>
    createAssociatedTokenAccountIdempotentInstruction(signer, ata(token, owner), owner, token);
  tx.add(ensure(mint, signer), ensure(raw.yesMint, signer), ensure(raw.noMint, signer));
  if (order.kind === "buy") {
    if (!eligibleMarket(m, builder, nowSeconds(), { qa: qaMarketsOn(network) }))
      throw new Error("This market is closed or has no liquidity.");
    if (
      !Number.isSafeInteger(order.minimum) ||
      order.minimum <= 0 ||
      marketQuote(m, order.side, order.amount, nowSeconds()).payout < order.minimum
    )
      throw new Error("The payout changed. Choose the market again.");
    tx.add(ensure(mint, PROTOCOL_DAO));
    if (!signer.equals(raw.authority)) tx.add(ensure(mint, raw.authority));
    tx.add(
      await client.ix.swap({
        signer,
        market,
        direction: order.side === "yes" ? "usdcToYes" : "usdcToNo",
        amountIn: order.amount,
        minOutput: order.minimum,
        creatorAuthority: raw.authority,
        collateralMint: mint,
      }),
    );
  } else {
    if (
      m.winner !== (order.side === "yes" ? 1 : 2) ||
      (await balance(client, order.side === "yes" ? raw.yesMint : raw.noMint, signer)) !== order.amount
    )
      throw new Error("Refresh the winning balance before claiming.");
    tx.add(await client.ix.claimWinnings({ signer, market, collateralMint: mint }));
  }
  tx.feePayer = signer;
  return tx;
}

/** A standalone market in the app's currency: the only kind the app lists or bets on. */
const ours = (client: PmAmmClient, account: MarketAccount) =>
  account.group.equals(PublicKey.default) && account.collateralMint.equals(client.collateralMint);

/** Include closed markets so an unclaimed position stays discoverable after its Loan ends. */
export async function creatorMarkets(client: PmAmmClient, creator: string) {
  const rows = await client.program.account.market.all([{ memcmp: { offset: 8, bytes: creator } }]);
  return rows.filter(({ account }) => ours(client, account));
}

/** One market of the creator, open or closed; undefined for any other account. */
export async function creatorMarket(
  client: PmAmmClient,
  key: PublicKey,
  creator: string,
): Promise<Market | undefined> {
  const account = await client.program.account.market.fetchNullable(key);
  if (!account || !ours(client, account)) return undefined;
  const market = readMarket(key, account);
  return market.creator === creator ? market : undefined;
}
