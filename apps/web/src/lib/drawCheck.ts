import {
  type DrawCheckField,
  type PmMarket,
  type PmSide,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TERMS_VERSION,
  verifyDrawTransaction,
} from "@card-margin/sdk";
import { type Address, address, getTransactionDecoder } from "@solana/kit";
import { formatDeadline } from "./borrow";
import type { CustodyQuote } from "./cc";
import { type DrawConfig, fromBase64, readDrawConfig } from "./chain";
import { readCardCollection } from "./coreAsset";
import type { CardStandard } from "./loans";
import { loadPnftLookupTable, loadSettleLookupTable } from "./lookupTable";

/** The terms version this app shows and asks the Attestor to sign. */
export const DRAW_TERMS_VERSION = TERMS_VERSION;

/** What the ticket showed before the Player pressed Long or Short; the Draw the wallet is asked to sign must say the same. */
export type ShownDraw = {
  /** The Player's wallet: the Draw's fee payer. */
  player: Address;
  card: Address;
  termsVersion: number;
  /** The largest fee shown, in USDC base units. */
  maxFee: bigint;
  /** The earliest Deadline shown, in unix seconds. */
  minDeadline: bigint;
  principal: bigint;
  /** The Loan number read from the chain after the Deposit. */
  loanNumber: bigint;
  /** The end of the Buyback Window the page showed, in unix seconds (the rounded-down second the Attestor reads too). */
  windowEnd: bigint;
  /** The Quote this page fetched: the Draw must carry exactly its fields and its own Ed25519 data. */
  quote: CustodyQuote;
  /** The bet the ticket showed, when the Draw carries it: the whole principal buys `side` of `market` for at least `minOutput`. */
  swap?: {
    market: PmMarket;
    side: PmSide;
    minOutput: bigint;
  } /** Ticket 77: the Pack Split seat the Draw takes, when it pays for one. */;
  split?: { split: Address; answer: number };
};

export type DrawCheck = { ok: true } | { ok: false; field: DrawCheckField; message: string };

/** The chain's own answers the check needs, passed in so it can be tested: the Config and the one known lookup table. */
export type DrawCheckDeps = {
  config: DrawConfig;
  lookupTables: Record<Address, Address[]>;
  /** The Card's own collection, read from the Card's account as the Attestor reads it. */
  collection: Address;
  /** The Card's standard, so the check expects `draw`, `draw_pnft` or `draw_legacy`; Core when absent. */
  standard?: CardStandard;
};

/** Reads the Config, the lookup table and the Card's own collection from the chain; throws when either cannot be read. */
export async function loadDrawCheckDeps(
  card: Address,
  standard: CardStandard = "core",
): Promise<DrawCheckDeps> {
  if (standard !== "core") {
    // A pNFT or legacy NFT has no collection account of its own: the Draw is checked against its Metadata, derived from the mint.
    const [config, lookupTables] = await Promise.all([readDrawConfig(), loadPnftLookupTable()]);
    return { config, lookupTables, collection: card, standard };
  }
  const [config, lookupTables, collection] = await Promise.all([
    readDrawConfig(),
    loadSettleLookupTable(),
    readCardCollection(card),
  ]);
  return { config, lookupTables, collection, standard };
}

const stop = (
  field: DrawCheck extends infer T ? (T extends { field: infer F } ? F : never) : never,
  message: string,
): DrawCheck => ({
  ok: false,
  field,
  message: `${message} Nothing was signed. Your Card is safe in its Custody; try again, or take it back.`,
});

/**
 * The browser's check, before the wallet is asked: the transaction the Attestor returned must be exactly a Draw (three
 * instructions, the Player and the Config's Attestor as the only signers, every account the one this page derives) with
 * the terms version, fee ceiling, earliest Deadline, principal and Loan number the ticket showed. The rule itself is the
 * SDK's `verifyDrawTransaction`, which the Attestor runs too.
 */
export async function checkDrawTransaction(
  transactionBase64: string,
  shown: ShownDraw,
  deps: DrawCheckDeps,
): Promise<DrawCheck> {
  let transaction: ReturnType<ReturnType<typeof getTransactionDecoder>["decode"]>;
  try {
    transaction = getTransactionDecoder().decode(fromBase64(transactionBase64));
  } catch {
    return stop("transaction", "The loan the server prepared could not be read, so it was not trusted.");
  }
  const result = await verifyDrawTransaction(transaction, {
    player: shown.player,
    attestor: deps.config.attestor,
    card: shown.card,
    ...(deps.standard === "pnft"
      ? { standard: STANDARD_PNFT }
      : deps.standard === "legacy"
        ? { standard: STANDARD_LEGACY }
        : { collection: deps.collection }),
    ccPolicy: deps.config.ccPolicy,
    usdcMint: deps.config.usdcMint,
    principal: shown.principal,
    expectedLoanNumber: shown.loanNumber,
    termsVersion: shown.termsVersion,
    maxFee: shown.maxFee,
    minDeadline: shown.minDeadline,
    lookupTables: deps.lookupTables,
    windowEnd: shown.windowEnd,
    quote: {
      price: BigInt(shown.quote.price),
      expiresAt: BigInt(shown.quote.expiresAt),
      quoteId: BigInt(shown.quote.quoteId),
      destinationOwner: address(shown.quote.destinationOwner),
      memo: shown.quote.memo,
      ed25519Data: shown.quote.ed25519Instruction.data,
    },
    ...(shown.swap ? { swap: shown.swap } : {}),
    ...(shown.split ? { split: shown.split } : {}),
  });
  if (result.ok) return { ok: true };
  return stop(result.field, MESSAGES[result.field](shown, result.detail));
}

const MESSAGES: Record<DrawCheckField, (shown: ShownDraw, detail: string) => string> = {
  transaction: () => "The loan the server prepared could not be read, so it was not trusted.",
  lookupTable: () => "The loan the server prepared uses data we do not recognise.",
  signers: () => "The loan the server prepared asks for signatures other than yours and ours.",
  instructions: () => "The loan the server prepared does more than borrow.",
  computeBudget: () => "The loan the server prepared sets a transaction fee we did not show you.",
  verification: () => "The loan the server prepared holds a price check we do not recognise.",
  accounts: () =>
    "The loan the server prepared names accounts other than the ones for this Card and your wallet.",
  termsVersion: (shown) =>
    `The loan the server prepared is under different terms than version ${shown.termsVersion}, the one you were shown.`,
  maxFee: () => "The loan the server prepared allows a different fee than the one you were shown.",
  minDeadline: (shown) =>
    `The loan the server prepared sets an earlier Deadline than the ${formatDeadline(shown.minDeadline)} you were shown.`,
  principal: () => "The loan the server prepared borrows a different amount than you chose.",
  loanNumber: () => "The loan the server prepared is for a different deposit than yours.",
  windowEnd: () =>
    "The loan the server prepared uses a different end for the buyback window than the one you were shown.",
  quote: () =>
    "The loan the server prepared uses a different price offer than the one we fetched for your Card.",
  swap: () => "The loan the server prepared places a different bet than the one you chose.",
  split: () => "The loan the server prepared takes a different seat than the one you chose.",
};
