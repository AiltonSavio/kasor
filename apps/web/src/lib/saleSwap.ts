import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  MPL_CORE_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getTransactionEncoder,
  type Instruction,
  isSolanaError,
  pipe,
  SOLANA_ERROR__TRANSACTION__TOO_MANY_ACCOUNT_ADDRESSES,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { CcError, parseCustodyQuote } from "./cc";
import { COLLECTION, NETWORKS, type Network } from "./config";
import { fitSwap, SwapTooLarge } from "./swapFit";
import {
  COMPUTE_BUDGET,
  computeBudgetInstruction,
  type SwapInstructions,
  type SwapQuote,
  SwapRefused,
} from "./tokenSwap";
import { assertFits, TransactionTooLarge } from "./txs";

const CC_BUYBACK_PROGRAM = "CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF";
/** Collector Crypt's buyback policy: the delegate that pays a sale out of its treasury. */
export const CC_POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const ED25519_PROGRAM = "Ed25519SigVerify111111111111111111111111111";
const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const INSTRUCTIONS_SYSVAR = address("Sysvar1nstructions1111111111111111111111111");
const MEMO_PROGRAM = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
/** `authorize_and_pay`'s Anchor discriminator. */
const AUTHORIZE_AND_PAY = [196, 1, 233, 204, 98, 232, 22, 54];
/**
 * The whole transaction's compute limit: the sale ran at about 73,000 units and a swap at up to 110,000 on mainnet.
 * The priority fee is Jupiter's unit price times this, so it is no larger than the runs need twice over.
 */
const SALE_SWAP_UNITS = 400_000;
/** A Quote must outlive the wallet's approval and the send. */
const QUOTE_MARGIN_SECS = 60;
const U64_MAX = 0xffff_ffff_ffff_ffffn;
/** Jupiter's route caps tried, widest first: no cap (its best route), then narrower ones. */
const ROUTE_CAPS = [undefined, 40, 30, 24, 20] as const;

/** Collector Crypt's Quote for a sale its holder builds: every account `authorize_and_pay` is handed. */
export type SaleQuote = {
  price: bigint;
  quoteId: bigint;
  expiresAt: number;
  memo: string;
  destinationOwner: Address;
  treasury: Address;
  quoteMarker: Address;
  rentVault: Address;
  /** Core is the one standard Kasor builds a sale for. */
  standard: string;
  verification: Instruction;
};

/**
 * Reads `POST /api/buyback`'s answer to a request naming `sellerProgram`. Refused unless it pays this network's USDC
 * through Collector Crypt's program and lasts past the approval: the wallet signs what is built from it.
 */
export function parseSaleQuote(
  status: number,
  body: unknown,
  at: { network: Network; now: number },
): SaleQuote {
  const q = parseCustodyQuote(status, body);
  const bad = (why: string) => new CcError(`The buyback quote ${why}`, 502);
  const key = (name: string) => {
    const value = q[name];
    if (typeof value !== "string") throw bad(`is missing ${name}`);
    return address(value);
  };
  if (q.paymentMint !== NETWORKS[at.network].usdcMint) throw bad("pays in another token");
  if (q.ccProgram !== CC_BUYBACK_PROGRAM) throw bad("names another program");
  if (q.tokenProgram !== TOKEN_PROGRAM_ADDRESS) throw bad("names another token program");
  if (q.ed25519Instruction.programId !== ED25519_PROGRAM) throw bad("is checked by another program");
  if (!/^[1-9]\d*$/.test(q.price) || !/^\d+$/.test(q.quoteId)) throw bad("has no price");
  if (BigInt(q.price) > U64_MAX || BigInt(q.quoteId) > U64_MAX) throw bad("has a figure out of range");
  if (!Number.isSafeInteger(q.expiresAt)) throw bad("has no end");
  if (q.expiresAt < at.now + QUOTE_MARGIN_SECS) throw bad("has run out");
  return {
    price: BigInt(q.price),
    quoteId: BigInt(q.quoteId),
    expiresAt: q.expiresAt,
    memo: q.memo,
    destinationOwner: key("destinationOwner"),
    treasury: key("treasury"),
    quoteMarker: key("quoteMarker"),
    rentVault: key("rentVault"),
    standard: typeof q.standard === "string" ? q.standard : "",
    verification: {
      programAddress: address(ED25519_PROGRAM),
      data: Uint8Array.from(atob(q.ed25519Instruction.data), (c) => c.charCodeAt(0)),
    },
  };
}

/**
 * The sale's accounts that are the same for every Card: what Kasor's sale lookup table holds on each network. With the
 * table the sale is 725 bytes instead of 1,001, which is the room a two-pool route needs.
 */
export const SALE_TABLE_ENTRIES: Record<Network, Address[]> = Object.fromEntries(
  (["devnet", "mainnet"] as const).map((network) => [
    network,
    [
      MPL_CORE_PROGRAM_ADDRESS,
      COLLECTION,
      CC_POLICY,
      SYSTEM_PROGRAM,
      INSTRUCTIONS_SYSVAR,
      MEMO_PROGRAM,
      address(CC_BUYBACK_PROGRAM),
      address(ED25519_PROGRAM),
      ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
      TOKEN_PROGRAM_ADDRESS,
      address(NETWORKS[network].usdcMint),
      address(COMPUTE_BUDGET),
    ],
  ]),
) as Record<Network, Address[]>;

const R = AccountRole.READONLY;
const W = AccountRole.WRITABLE;
const of = (at: Address, role: AccountRole) => ({ address: at, role });

/**
 * A held Core Card's sale to Collector Crypt, as its holder sends it: the Quote's signature check, the seller's USDC
 * account, the Card's transfer and `authorize_and_pay`, which pays the Quote's price for that transfer.
 */
async function saleInstructions(
  card: Address,
  seller: Address,
  quote: SaleQuote,
  usdcMint: Address,
): Promise<Instruction[]> {
  const [sellerUsdc] = await findAssociatedTokenPda({
    owner: seller,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: usdcMint,
  });
  const memo = new TextEncoder().encode(quote.memo);
  const data = new Uint8Array(36 + memo.length);
  const view = new DataView(data.buffer);
  data.set(AUTHORIZE_AND_PAY, 0);
  view.setBigUint64(8, quote.price, true);
  view.setBigUint64(16, quote.quoteId, true);
  view.setBigInt64(24, BigInt(quote.expiresAt), true);
  view.setUint32(32, memo.length, true);
  data.set(memo, 36);
  return [
    quote.verification,
    {
      programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
      // CreateIdempotent: a first sale opens the account its USDC lands in
      data: new Uint8Array([1]),
      accounts: [
        of(seller, AccountRole.WRITABLE_SIGNER),
        of(sellerUsdc, W),
        of(seller, R),
        of(usdcMint, R),
        of(SYSTEM_PROGRAM, R),
        of(TOKEN_PROGRAM_ADDRESS, R),
      ],
    },
    {
      programAddress: MPL_CORE_PROGRAM_ADDRESS,
      // TransferV1 with no compression proof; the payer is the owner
      data: new Uint8Array([14, 0]),
      accounts: [
        of(card, W),
        of(COLLECTION, R),
        of(seller, AccountRole.WRITABLE_SIGNER),
        of(MPL_CORE_PROGRAM_ADDRESS, R),
        of(quote.destinationOwner, R),
        of(SYSTEM_PROGRAM, R),
        of(MPL_CORE_PROGRAM_ADDRESS, R),
      ],
    },
    {
      programAddress: address(CC_BUYBACK_PROGRAM),
      data,
      accounts: [
        of(CC_POLICY, R),
        of(seller, AccountRole.READONLY_SIGNER),
        of(card, R),
        of(quote.destinationOwner, R),
        of(quote.treasury, W),
        of(sellerUsdc, W),
        of(usdcMint, R),
        of(INSTRUCTIONS_SYSVAR, R),
        of(quote.quoteMarker, W),
        of(quote.rentVault, W),
        of(SYSTEM_PROGRAM, R),
        of(TOKEN_PROGRAM_ADDRESS, R),
        of(MEMO_PROGRAM, R),
      ],
    },
  ];
}

/** The sale cannot share a transaction with the swap: its route is too large, or the Card is not a Core Card. */
export class SaleSwapUnfit extends SwapRefused {
  constructor(message = "This sale and its swap do not fit one transaction.") {
    super(message);
    this.name = "SaleSwapUnfit";
  }
}

export type SaleSwapDeps = {
  network: Network;
  /** The network whose USDC `quoteBuy` spends: Jupiter's is mainnet's, so only there do the two halves meet. */
  swapNetwork: Network;
  /** Unix seconds. */
  now: () => number;
  /** Collector Crypt's Quote for `seller` selling `card` itself. */
  saleQuote: (card: Address, seller: Address) => Promise<SaleQuote>;
  /** Jupiter's quote of exactly `usdc` into the token, on a route of at most `maxAccounts` accounts. */
  quoteBuy: (input: {
    outputMint: string;
    usdc: bigint;
    maxAccounts?: number;
  }) => Promise<SwapQuote & { outAmount: bigint }>;
  swapInstructions: (quote: SwapQuote, player: Address) => Promise<SwapInstructions>;
  /** The addresses each lookup table holds. */
  tables: (tables: Address[]) => Promise<Record<Address, Address[]>>;
  /** Kasor's table of the sale's fixed accounts (`SALE_TABLE_ENTRIES`), where one exists. */
  saleTable: Address | undefined;
  blockhash: () => Promise<{ blockhash: Blockhash; lastValidBlockHeight: bigint }>;
};

export type SaleSwap = {
  /** The transaction for the seller to sign: nothing else signs it. */
  bytes: Uint8Array;
  lastValidBlockHeight: bigint;
  /** When Collector Crypt's Quote inside it runs out, in Unix seconds: it must land before then. */
  quoteExpiresAt: number;
  /** What the sale pays, in USDC base units: all of it is swapped. */
  sale: bigint;
  /** What the swap is quoted to pay, and the least it may pay, in the token's base units. */
  outAmount: bigint;
  minOut: bigint;
  impact: number;
};

/**
 * One transaction that sells a held Core Card to Collector Crypt and swaps the USDC it pays into `mint`: if either
 * fails, neither happened and the seller still holds the Card. The swap spends exactly the Quote's price; only what it
 * pays out can slip, down to `minOut`. Throws `SaleSwapUnfit` when no route shares the transaction.
 */
export async function saleSwapBytes(
  input: { card: Address; seller: Address; mint: string },
  deps: SaleSwapDeps,
): Promise<SaleSwap> {
  const quote = await deps.saleQuote(input.card, input.seller);
  // The swap must spend the USDC the sale pays: a swap of another network's USDC shares no transaction with it.
  if (deps.swapNetwork !== deps.network || quote.standard !== "core") throw new SaleSwapUnfit();
  const sale = await saleInstructions(
    input.card,
    input.seller,
    quote,
    address(NETWORKS[deps.network].usdcMint),
  );
  const ours = deps.saleTable ? [deps.saleTable] : [];
  let lastValidBlockHeight = 0n;
  try {
    const fitted = await fitSwap(
      "the sale",
      {
        quote: (maxAccounts) => deps.quoteBuy({ outputMint: input.mint, usdc: quote.price, maxAccounts }),
        build: async (swapQuote) => {
          const swap = await deps.swapInstructions(swapQuote, input.seller);
          if (
            swap.instructions.some((ix) =>
              ix.accounts?.some(
                (a) =>
                  (a.role === AccountRole.READONLY_SIGNER || a.role === AccountRole.WRITABLE_SIGNER) &&
                  a.address !== input.seller,
              ),
            )
          )
            throw new SwapRefused("The swap could not be built. Try again.");
          const [tables, blockhash] = await Promise.all([
            deps.tables([...ours, ...swap.tables]),
            deps.blockhash(),
          ]);
          lastValidBlockHeight = blockhash.lastValidBlockHeight;
          const message = pipe(
            createTransactionMessage({ version: 0 }),
            (m) => setTransactionMessageFeePayer(input.seller, m),
            (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
            (m) =>
              appendTransactionMessageInstructions(
                [
                  computeBudgetInstruction(2, BigInt(SALE_SWAP_UNITS)),
                  computeBudgetInstruction(3, swap.unitPrice),
                  ...sale,
                  ...swap.instructions,
                ],
                m,
              ),
            (m) => compressTransactionMessageUsingAddressLookupTables(m, tables),
          );
          let compiled: ReturnType<typeof compileTransaction>;
          try {
            compiled = compileTransaction(message);
          } catch (error) {
            if (isSolanaError(error, SOLANA_ERROR__TRANSACTION__TOO_MANY_ACCOUNT_ADDRESSES))
              throw new TransactionTooLarge();
            throw error;
          }
          const bytes = assertFits(new Uint8Array(getTransactionEncoder().encode(compiled)));
          return bytes;
        },
      },
      ROUTE_CAPS,
    );
    const swapQuote = fitted.quote as SwapQuote & { outAmount: bigint };
    if (quote.expiresAt < deps.now() + QUOTE_MARGIN_SECS)
      throw new SwapRefused("The buyback quote has run out. Try again.");
    return {
      bytes: fitted.bytes,
      lastValidBlockHeight,
      quoteExpiresAt: quote.expiresAt,
      sale: quote.price,
      outAmount: swapQuote.outAmount,
      minOut: swapQuote.receiveMin,
      impact: swapQuote.impact,
    };
  } catch (error) {
    if (error instanceof SwapTooLarge) throw new SaleSwapUnfit();
    throw error;
  }
}
