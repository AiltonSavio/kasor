import {
  AccountRole,
  type Address,
  address,
  createNoopSigner,
  getAddressDecoder,
  getU64Encoder,
  type Instruction,
} from "@solana/kit";
import { getCreateAssociatedTokenIdempotentInstruction } from "@solana-program/token";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "./tokenAccount";

/** The $PREDICT pm-AMM program, the same address on devnet and mainnet. */
export const PM_AMM_PROGRAM_ADDRESS = address("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/** The protocol DAO whose USDC account takes half of every swap fee (`PROTOCOL_DAO` in `@pm-amm/sdk`). */
export const PM_PROTOCOL_DAO = address("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");

/**
 * The compute limit of a Draw that carries its bet. A Draw alone asks for 200,000 units; a swap used up to 611,158 on devnet
 * (ticket 39), and each token account created about 25,000, so 1,000,000 leaves room under the 1,400,000 a transaction may use.
 */
export const BUNDLE_COMPUTE_UNIT_LIMIT = 1_000_000;

const MARKET_DISCRIMINATOR = [219, 190, 213, 55, 0, 227, 198, 154];
const SWAP_DISCRIMINATOR = [248, 198, 158, 145, 225, 117, 135, 200];
const CLAIM_WINNINGS_DISCRIMINATOR = [161, 215, 24, 59, 14, 236, 242, 221];
/** `SwapDirection::UsdcToYes` and `UsdcToNo` in the program's IDL. */
const BUY = { yes: 0, no: 1 } as const;

/** The fields of a pm-AMM `Market` account a bet and its winnings need. */
export type PmMarket = {
  address: Address;
  /** The market's creator, who posts the result and takes half the swap fee. */
  authority: Address;
  collateralMint: Address;
  yesMint: Address;
  noMint: Address;
  vault: Address;
  /** Unix seconds from which the market trades. */
  startTs: bigint;
  /** Unix seconds after which nothing more can be bought. */
  endTs: bigint;
  /** `l_zero`, the pool's liquidity as the program stores it (an I80F48 in 128 bits); zero for a market nobody seeded. */
  liquidity: bigint;
  resolved: boolean;
  /** 0 before a result, 1 YES, 2 NO. */
  winningSide: number;
  /** The default address for a standalone binary market. */
  group: Address;
};

export type PmSide = "yes" | "no";

/** Reads a `Market` account (Anchor, Borsh): its discriminator, then the fields at their fixed offsets. */
export function decodePmMarket(market: Address, data: Uint8Array): PmMarket {
  if (data.length < 413 || !MARKET_DISCRIMINATOR.every((b, i) => data[i] === b))
    throw new Error(`${market} is not a pm-AMM market`);
  const key = (at: number) => getAddressDecoder().decode(data.subarray(at, at + 32));
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    address: market,
    authority: key(8),
    collateralMint: key(48),
    yesMint: key(80),
    noMint: key(112),
    vault: key(144),
    startTs: view.getBigInt64(176, true),
    endTs: view.getBigInt64(184, true),
    liquidity: view.getBigUint64(192, true) | (view.getBigUint64(200, true) << 64n),
    resolved: data[312] === 1,
    winningSide: data[313] as number,
    group: key(381),
  };
}

const tokenAccount = async (owner: Address, mint: Address) =>
  (await findAssociatedTokenPda({ owner, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];

const writable = (a: Address) => ({ address: a, role: AccountRole.WRITABLE });
const readonly = (a: Address) => ({ address: a, role: AccountRole.READONLY });
const u64 = (n: bigint) => getU64Encoder().encode(n);

/** The Player's USDC, YES and NO token accounts for a market. */
export async function findPmPlayerAccounts(player: Address, market: PmMarket) {
  const [collateral, yes, no] = await Promise.all([
    tokenAccount(player, market.collateralMint),
    tokenAccount(player, market.yesMint),
    tokenAccount(player, market.noMint),
  ]);
  return { collateral, yes, no };
}

/**
 * Buy one side of a market with `amountIn` of the Player's USDC: the `CreateIdempotent` instructions for the Player's YES and NO
 * token accounts named in `create` (the swap needs both to exist), then the swap. The creator's fee account is always passed,
 * so the market's own creator cannot buy this way (the program wants it left out for them).
 */
export async function getPmSwapInstructions(input: {
  player: Address;
  market: PmMarket;
  side: PmSide;
  amountIn: bigint;
  minOutput: bigint;
  create: { yes: boolean; no: boolean };
}): Promise<Instruction[]> {
  const { player, market } = input;
  if (player === market.authority) throw new Error("the market's creator cannot buy through this swap");
  const [mine, { dao, creator }] = await Promise.all([
    findPmPlayerAccounts(player, market),
    findPmFeeAccounts(market),
  ]);
  const create = (mint: Address, ata: Address): Instruction =>
    getCreateAssociatedTokenIdempotentInstruction({
      payer: createNoopSigner(player),
      ata,
      owner: player,
      mint,
    });
  const instructions: Instruction[] = [];
  if (input.create.yes) instructions.push(create(market.yesMint, mine.yes));
  if (input.create.no) instructions.push(create(market.noMint, mine.no));
  instructions.push({
    programAddress: PM_AMM_PROGRAM_ADDRESS,
    accounts: [
      { address: player, role: AccountRole.WRITABLE_SIGNER },
      writable(market.address),
      readonly(market.collateralMint),
      writable(market.yesMint),
      writable(market.noMint),
      writable(market.vault),
      writable(mine.collateral),
      writable(mine.yes),
      writable(mine.no),
      writable(dao),
      writable(creator),
      readonly(TOKEN_PROGRAM_ADDRESS),
    ],
    data: new Uint8Array([
      ...SWAP_DISCRIMINATOR,
      BUY[input.side],
      ...u64(input.amountIn),
      ...u64(input.minOutput),
    ]),
  });
  return instructions;
}

/** Redeem `amount` winning tokens of a resolved market for the same amount of USDC, into the Player's USDC account. */
export async function getPmClaimWinningsInstruction(input: {
  player: Address;
  market: PmMarket;
  amount: bigint;
}): Promise<Instruction> {
  const { player, market } = input;
  const mine = await findPmPlayerAccounts(player, market);
  return {
    programAddress: PM_AMM_PROGRAM_ADDRESS,
    accounts: [
      { address: player, role: AccountRole.WRITABLE_SIGNER },
      readonly(market.address),
      readonly(market.collateralMint),
      writable(market.yesMint),
      writable(market.noMint),
      writable(market.vault),
      writable(mine.yes),
      writable(mine.no),
      writable(mine.collateral),
      readonly(TOKEN_PROGRAM_ADDRESS),
    ],
    data: new Uint8Array([...CLAIM_WINNINGS_DISCRIMINATOR, ...u64(input.amount)]),
  };
}

/** The USDC accounts that take a swap's fee: half to the protocol DAO, half to the market's creator. */
export async function findPmFeeAccounts(market: PmMarket): Promise<{ dao: Address; creator: Address }> {
  const [dao, creator] = await Promise.all([
    tokenAccount(PM_PROTOCOL_DAO, market.collateralMint),
    tokenAccount(market.authority, market.collateralMint),
  ]);
  return { dao, creator };
}

/** The addresses a market's bets and winnings name that are the same for every Player: what its lookup table holds. */
export async function pmMarketTableAddresses(market: PmMarket): Promise<Address[]> {
  const { dao, creator } = await findPmFeeAccounts(market);
  return [market.address, market.yesMint, market.noMint, market.vault, dao, creator];
}
