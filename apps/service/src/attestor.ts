import {
  BUNDLE_COMPUTE_UNIT_LIMIT,
  type CollectorCryptQuote,
  type Config,
  type DrawPlanError,
  type DrawRefusal,
  type DrawRefusalCause,
  decodePnftMetadata,
  drawLimitsOf,
  drawSizeRefusal,
  FOUNDATION_RULE_SET_ADDRESS,
  findKasorPda,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  findPoolTokenAddress,
  getDrawInstructions,
  getDrawLegacyInstructions,
  getDrawPnftInstructions,
  getJoinSplitInstructionAsync,
  getPmSwapInstructions,
  LoanState,
  PNFT_SETTLE_MEMO_MAX_LEN,
  planDraw,
  STANDARD_CORE,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TERMS_VERSION,
  TOKEN_STANDARD_NON_FUNGIBLE,
  verifyDrawTransaction,
} from "@kasor/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  assertIsTransactionWithinSizeLimit,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  getBase58Decoder,
  getBase64Decoder,
  getTransactionEncoder,
  type KeyPairSigner,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { readTokenAllowance } from "./allowance";
import type { CollectorCrypt } from "./cc";
import type { Chain } from "./chain";
import { CORE_PROGRAM, parseCoreAsset } from "./core";
import { type EmailStore, isEmail } from "./email";
import {
  type LegacyProblem,
  QUOTE_STANDARD_LEGACY,
  readLegacyHolding,
  readLegacyMetadata,
} from "./legacy-asset";
import {
  type PmSettings,
  parseSwap,
  planSwap,
  type SwapPlan,
  type SwapRefusal,
  type SwapRequest,
} from "./pm-swap";
import {
  checkRuleSetRevision,
  custodyHolding,
  decodeTokenAccount,
  type PnftProblem,
  readCustodyHolding,
  readPnftMetadata,
} from "./pnft-asset";
import { readProgramHash } from "./program-hash";
import { expectedQuote, parseQuote, QUOTE_MIN_LIFETIME_SECS, quoteIsForCustody } from "./quote";
import { checkSeat, parseSeat, type SeatRequest } from "./split-seat";

const UNSET_TREASURY = "11111111111111111111111111111111";
const _COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";

/** What a Player's client sends. The end of the Buyback Window is not in it: the Attestor reads that itself. */
export interface AttestRequest {
  card: string;
  player: string;
  /** USDC base units, a whole number. */
  principal: string | bigint;
  /**
   * What the Player was shown and accepted, all three required and none defaulted: a browser tab opened before the
   * terms existed sends none of them and is refused, not handed a Draw.
   */
  /** The terms version, a whole number; this service builds `TERMS_VERSION` only. */
  termsVersion: number;
  /** The most the Player accepted as a fee, USDC base units. */
  maxFee: string | bigint;
  /** The earliest Deadline the Player accepted, unix seconds. */
  minDeadline: string | bigint;
  /** The `quote` object of Collector Crypt's response for the Card's Custody, or the whole response. */
  quote: unknown;
  /**
   * Optional. The bet the Loan pays for, to ride in the same transaction: the whole principal buys `side` of `market` for at
   * least `minOutput` (outcome-token base units, a whole number). The answer is that transaction or a refusal, never a Draw
   * without it: `swap-unavailable` and `swap-too-large` mean this bet cannot be borrowed for now.
   */
  swap?: { market: string; side: "yes" | "no"; minOutput: string | bigint };
  /**
   * Optional. The Pack Split seat the Loan pays for (ticket 77): the whole principal takes `answer` of `split`, in the same
   * transaction. Never with `swap`. A seat that is gone, taken or priced other than the principal is refused, unsigned.
   */
  split?: { split: string; answer: number };
  /**
   * Optional. An address the Player leaves for this Loan alone: one message if the automatic sale has not confirmed by the
   * Deadline. It is kept only until the Loan closes. Refused as `email-unavailable` where no store is configured.
   */
  email?: string;
}

export interface AttestDeps {
  attestor: KeyPairSigner;
  chain: Chain;
  cc: CollectorCrypt;
  /** Unix seconds. */
  now?: () => bigint;
  /**
   * Address lookup tables (address to the addresses it holds) the Draw is built on. The transaction may name these tables and no
   * others. Without one the Draw is about 1,160 bytes with a 256-byte memo, close to the 1,232 limit.
   */
  lookupTables?: Record<Address, Address[]>;
  /**
   * Our own lookup table for programmable NFTs. A pNFT Draw is compressed with this table alone and a Core Draw with
   * `lookupTables` alone, so the table the server used is the one the browser, which loads only the Card's own, can read.
   */
  pnftLookupTables?: Record<Address, Address[]>;
  /**
   * Collector Crypt's USDC treasury account, the one `cc_buyback` pays a Settle from as a delegate. When set, the Attestor
   * reads its delegate and delegated amount before co-signing and refuses a Draw the allowance could not pay. Leave it
   * out to switch the check off.
   */
  allowance: { treasury: Address } | "off";
  /** The release gate, required so it cannot be left out: the Players the Attestor signs for, or `everyone` on purpose. A list, even an empty one, is a list. */
  allowedPlayers: readonly Address[] | "everyone";
  /** Where the optional email of a Draw is kept; `off` refuses a request that carries an address. Required. */
  emails: EmailStore | "off";
  /** A Quote must have this long left, so the Player has time to sign and send. Default `QUOTE_MIN_LIFETIME_SECS`. */
  quoteMinLifetimeSecs?: bigint;
  /**
   * Programmable NFTs, required so it cannot be left out. `off` refuses every pNFT Card plainly: use it on a cluster whose
   * program has no pNFT instructions yet. Otherwise the revision of the Metaplex Foundation rule set that was reviewed for
   * this cluster: a Card is lent against only while the rule set's latest revision is that number, because a new revision
   * could make a Card in our Custody impossible to move.
   */
  pnft: { reviewedRuleSetRevision: number; ccBuybackHash?: string } | "off";
  /**
   * Legacy Token Metadata NFTs (Loan standard 2), required so it cannot be left out. `off` refuses every legacy Draw plainly
   * (the default until the switch-on condition of ticket 116 holds); on, with the `cc_buyback` hash the legacy Settle was
   * tested against, a Draw is signed only while the deployed program is that one.
   */
  legacy: { ccBuybackHash?: string } | "off";
  /** pm-AMM bets bundled with their Draw: our market creator and the lookup table of its markets. Absent, none is bundled. */
  pm?: PmSettings;
  /** Unix seconds for the minutes the `cc_buyback` hash is kept; the wall clock when absent. For tests. */
  hashClock?: () => number;
  /** Told when something needs a person: a rule set whose latest revision is not the reviewed one. Never awaited by a Draw. */
  alert?: (alert: AttestorAlert) => void | Promise<void>;
}

/** An event the Attestor raises for a person, besides refusing the Draw it came with. */
export interface AttestorAlert {
  event: "rule-set-revision-unreviewed" | "cc-buyback-changed" | "legacy-card-frozen";
  text: string;
}

/** The reasons the Attestor refuses a Draw, named so a client can tell the Player. */
export type RefusalReason =
  | "invalid-request"
  | "loan-not-found"
  | "loan-already-drawn"
  | "not-the-loans-player"
  | "paused"
  | "not-the-configured-attestor"
  | "card-not-in-custody"
  | "player-usdc-account-missing"
  | "no-buyback"
  | "quote-expired"
  | "quote-does-not-match"
  | "window-ended"
  | "window-too-far"
  | "too-little-time-left"
  | "below-smallest-draw"
  | "above-share-limit"
  | "above-loan-cap"
  | "above-total-cap"
  | "above-pool-funds"
  | "treasury-not-set"
  | "above-total-cap-forfeited-principal"
  | "player-not-allowed"
  | "email-unavailable"
  | "buyback-allowance-too-low"
  | "buyback-allowance-unavailable"
  | "terms-version-unsupported"
  | "fee-above-max"
  | "deadline-below-min"
  | "draw-too-large"
  | "unsupported-standard"
  | "pnft-not-enabled"
  | "legacy-not-enabled"
  | "card-not-a-pnft"
  | "card-not-a-legacy-nft"
  | "card-not-collector-crypts"
  | "card-encumbered"
  | "card-not-held"
  | "quote-memo-too-long"
  | "rule-set-not-allowed"
  | "rule-set-revision-unreviewed"
  | "swap-market-invalid"
  | "swap-market-closed"
  | "swap-unavailable"
  | "swap-too-large"
  | "split-unavailable"
  | "split-seat-taken"
  | "split-price"
  | "split-too-large";

/** The Attestor could not check, which is not a refusal: try again. */
export type UnavailableReason =
  | "collector-crypt-unreachable"
  | "collector-crypt-busy"
  | "chain-unreachable"
  | "email-store-unavailable";

export interface DrawSummary {
  card: Address;
  custody: Address;
  loan: Address;
  player: Address;
  attestor: Address;
  principal: bigint;
  termsVersion: number;
  maxFee: bigint;
  minDeadline: bigint;
  fee: bigint;
  floor: bigint;
  /** From Collector Crypt's `buybackExpiresAt`. */
  windowEnd: bigint;
  /** What the Config implies if the Draw lands now; the program fixes it with its own clock. */
  deadline: bigint;
}

/** The two running totals and the cap the cap check read from the Config, in USDC base units. */
export interface AttestTotals {
  outstandingPrincipal: bigint;
  forfeitedUnpaid: bigint;
  maxOutstanding: bigint;
}

export type AttestOutcome = (
  | {
      ok: true;
      /** Base64 wire transaction, signed by the Attestor and waiting for the Player's signature. */
      transaction: string;
      blockhash: string;
      lastValidBlockHeight: bigint;
      draw: DrawSummary;
      /** Present when the Draw carries the Player's bet: the market table the transaction also looks addresses up in. */
      swap?: { table: Address };
    }
  | { ok: false; kind: "refused"; reason: RefusalReason; message: string }
  /** `detail` is for the service's own log: it can hold an RPC URL, so the HTTP wrapper does not send it. */
  | { ok: false; kind: "unavailable"; reason: UnavailableReason; message: string; detail: string }
) & {
  /** What the cap check read, present whenever the Config could be read, so a refusal shows both totals. */
  totals?: AttestTotals;
};

const refuse = (reason: RefusalReason, message: string): Extract<AttestOutcome, { ok: false }> => ({
  ok: false,
  kind: "refused",
  reason,
  message,
});
const unavailable = (reason: UnavailableReason, detail: string): Extract<AttestOutcome, { ok: false }> => ({
  ok: false,
  kind: "unavailable",
  reason,
  message:
    reason === "chain-unreachable"
      ? "The Attestor could not read the chain; try again."
      : reason === "email-store-unavailable"
        ? "The Attestor could not keep the address left for this Loan; try again."
        : reason === "collector-crypt-busy"
          ? "The Attestor has too many requests waiting on Collector Crypt; try again shortly."
          : "The Attestor could not reach Collector Crypt; try again.",
  detail,
});

type ParsedRequest = {
  card: Address;
  player: Address;
  principal: bigint;
  termsVersion: number;
  maxFee: bigint;
  minDeadline: bigint;
  quote: CollectorCryptQuote & { treasury?: string; standard?: string };
  email?: string;
  swap?: SwapRequest;
  split?: SeatRequest;
};

/** A whole number sent as a string of digits or a bigint; never a JavaScript number, which loses precision. */
function wholeNumber(value: unknown): bigint | null {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (typeof value === "string" && /^\d{1,20}$/.test(value)) return BigInt(value);
  return null;
}

function parseRequest(raw: unknown): ParsedRequest | { error: string } {
  const request = raw as Partial<AttestRequest> | null;
  if (!request || typeof request !== "object") return { error: "the request is not an object" };
  let card: Address;
  let player: Address;
  try {
    card = address(String(request.card));
  } catch {
    return { error: "card is not an address" };
  }
  try {
    player = address(String(request.player));
  } catch {
    return { error: "player is not an address" };
  }
  const raw_principal = request.principal;
  let principal: bigint;
  if (typeof raw_principal === "bigint") principal = raw_principal;
  else if (typeof raw_principal === "string" && /^\d{1,20}$/.test(raw_principal))
    principal = BigInt(raw_principal);
  else return { error: "principal is not a whole number of USDC base units" };
  if (principal <= 0n) return { error: "principal must be above zero" };
  const termsVersion = request.termsVersion;
  if (typeof termsVersion !== "number" || !Number.isInteger(termsVersion) || termsVersion < 0) {
    return { error: "termsVersion is required: the terms version the Player accepted" };
  }
  const maxFee = wholeNumber(request.maxFee);
  if (maxFee === null)
    return { error: "maxFee is required: the most the Player accepted as a fee, in USDC base units" };
  const minDeadline = wholeNumber(request.minDeadline);
  if (minDeadline === null)
    return { error: "minDeadline is required: the earliest Deadline the Player accepted, in unix seconds" };
  if (request.email !== undefined && !isEmail(request.email)) return { error: "email is not an address" };
  const parsed = parseQuote(request.quote);
  if ("error" in parsed) return { error: parsed.error };
  const swap = parseSwap(request.swap);
  if (swap && "error" in swap) return { error: swap.error };
  const split = parseSeat(request.split);
  if (split && "error" in split) return { error: split.error };
  if (swap && split) return { error: "a Loan pays for a bet or a Pack Split seat, not both" };
  return {
    card,
    player,
    principal,
    termsVersion,
    maxFee,
    minDeadline,
    quote: parsed.quote,
    ...(request.email !== undefined ? { email: request.email } : {}),
    ...(swap ? { swap } : {}),
    ...(split ? { split } : {}),
  };
}

const ALLOWANCE_WORDS =
  "Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it. Keep and Sell still work.";

/**
 * Collector Crypt pays a Settle from its treasury account as a delegate with a spending allowance. A Draw whose Quote
 * is above what is left would fail to settle, so it is refused. Anything the check cannot establish refuses too: the
 * treasury is missing, is not a token account, has another delegate, is not the one the Quote names, or cannot be read.
 */
async function checkAllowance(
  deps: Pick<AttestDeps, "chain" | "allowance">,
  input: { policy: Address; quote: { price: string; treasury?: string } },
): Promise<Extract<AttestOutcome, { ok: false }> | null> {
  if (deps.allowance === "off") return null;
  const { treasury } = deps.allowance;
  const unavailableRefusal = (why: string) =>
    refuse("buyback-allowance-unavailable", `${ALLOWANCE_WORDS} (${why})`);
  if (input.quote.treasury !== undefined && input.quote.treasury !== treasury) {
    return unavailableRefusal("the Quote names another treasury than the one checked");
  }
  let account: Awaited<ReturnType<Chain["getAccount"]>>;
  try {
    account = await deps.chain.getAccount(treasury);
  } catch {
    return unavailableRefusal("the treasury account could not be read");
  }
  const allowance =
    account && account.owner === TOKEN_PROGRAM_ADDRESS ? readTokenAllowance(account.data) : null;
  if (!allowance) return unavailableRefusal("the treasury is not a token account");
  if (allowance.delegate !== input.policy)
    return unavailableRefusal("the treasury has no delegate or another one");
  if (BigInt(input.quote.price) > allowance.delegatedAmount) {
    return refuse("buyback-allowance-too-low", ALLOWANCE_WORDS);
  }
  return null;
}

async function readChain(chain: Chain, input: { loanAddress: Address; card: Address; player: Address }) {
  const config = await chain.getConfig();
  const [tokenAddress] = await findAssociatedTokenPda({
    owner: input.player,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: config.usdcMint,
  });
  const [loan, cardAccount, tokenAccount] = await Promise.all([
    chain.getLoan(input.loanAddress),
    chain.getAccount(input.card),
    chain.getAccount(tokenAddress),
  ]);
  return {
    config,
    loan,
    cardAccount,
    token: { address: tokenAddress, exists: tokenAccount?.owner === TOKEN_PROGRAM_ADDRESS },
  };
}

/** `attestDraw` with its dependencies bound: the shape the web app's route calls, `attest(input)`. */
export function createAttestor(deps: AttestDeps): (input: AttestRequest) => Promise<AttestOutcome> {
  return (input) => attestDraw(input, deps);
}

/**
 * Checks a Draw against the Loan, the Config and Collector Crypt, and when the program would accept it returns the Draw
 * transaction signed by the Attestor and waiting for the Player. A Draw the program would refuse comes back as a named
 * refusal and is never signed. The Attestor signs only the transaction built here, and only `draw` lists its key.
 */
export async function attestDraw(rawRequest: AttestRequest, deps: AttestDeps): Promise<AttestOutcome> {
  const seen: { totals?: AttestTotals } = {};
  const outcome = await attest(rawRequest, deps, seen);
  return seen.totals ? { ...outcome, totals: seen.totals } : outcome;
}

type Refusal = { reason: RefusalReason; message: string };

/** The release gate: a wallet off the list is refused. The real path and the preflight both call this. */
function playerRefusal(allowed: AttestDeps["allowedPlayers"], player: Address): Refusal | null {
  if (allowed !== "everyone" && !allowed.includes(player)) {
    return {
      reason: "player-not-allowed",
      message: "This wallet is not on the list of wallets allowed to borrow yet.",
    };
  }
  return null;
}

/** New Draws paused, or no Treasury to forfeit to. */
function configRefusal(config: Config): Refusal | null {
  if (config.paused) return { reason: "paused", message: "New Draws are paused." };
  if (config.treasury === UNSET_TREASURY) {
    return {
      reason: "treasury-not-set",
      message: "The Config names no Treasury yet, so no Draw can be forfeited to one.",
    };
  }
  return null;
}

/** The Attestor's reason and message for each refusal of the Draw plan, by the program's error name or, where one name has two causes, the cause. */
const DRAW_REFUSALS: Record<DrawPlanError | DrawRefusalCause, Refusal> = {
  QuoteExpired: {
    reason: "quote-expired",
    message: "The Quote expires too soon to sign and send: ask Collector Crypt for a new one.",
  },
  "window-ended": { reason: "window-ended", message: "The Buyback Window has ended." },
  WindowEndOutOfBounds: {
    reason: "window-too-far",
    message: "The Buyback Window ends later than the Config accepts.",
  },
  TooLittleTimeLeft: {
    reason: "too-little-time-left",
    message: "Too little of the Buyback Window is left for a Loan.",
  },
  DeadlineBelowMin: {
    reason: "deadline-below-min",
    message: "The Deadline would be earlier than the earliest the Player accepted.",
  },
  BelowSmallestDraw: { reason: "below-smallest-draw", message: "The principal is below the smallest Draw." },
  AboveShareLimit: {
    reason: "above-share-limit",
    message: "The principal is above the share of the Buyback Price a Draw may take.",
  },
  AboveLoanCap: { reason: "above-loan-cap", message: "The principal is above the largest single Loan." },
  AboveTotalCap: { reason: "above-total-cap", message: "The Pool's total outstanding would pass its cap." },
  "forfeited-principal": {
    reason: "above-total-cap-forfeited-principal",
    message:
      "Principal of forfeited Loans not yet paid back, with the open Loans, would pass the Pool's cap.",
  },
  FeeAboveMax: { reason: "fee-above-max", message: "The fee is higher than the most the Player accepted." },
};

const drawRefusal = (refusal: DrawRefusal): Refusal => DRAW_REFUSALS[refusal.cause ?? refusal.error];

/**
 * The plan's refusals that come after the Attestor reads the Pool's funds. The Pool's funds are checked after the size limits and
 * before the fee: a Draw over both is refused for the Pool, and one whose times fail costs no read.
 */
const SIZE_AND_FEE: ReadonlySet<DrawPlanError> = new Set([
  "BelowSmallestDraw",
  "AboveShareLimit",
  "AboveLoanCap",
  "AboveTotalCap",
  "FeeAboveMax",
]);

/** A Draw the Pool's USDC account cannot pay: checked by the Attestor alone, after the program's own limits. */
function poolRefusal(principal: bigint, poolFunds: bigint | undefined): Refusal | null {
  if (poolFunds !== undefined && principal > poolFunds) {
    return {
      reason: "above-pool-funds",
      message: "The Pool does not hold enough USDC to lend this principal.",
    };
  }
  return null;
}

/** What the Pool's USDC token account holds; undefined when the account is not there, which the program itself then refuses. */
async function readPoolFunds(chain: Chain, config: Config): Promise<bigint | undefined> {
  const account = await chain.getAccount(await findPoolTokenAddress(config.usdcMint));
  return account ? (decodeTokenAccount(account.data)?.amount ?? undefined) : undefined;
}

const totalsOf = (config: Config): AttestTotals => ({
  outstandingPrincipal: config.outstandingPrincipal,
  forfeitedUnpaid: config.forfeitedUnpaid,
  maxOutstanding: config.limits.maxOutstanding,
});

/** What the browser asks before the Deposit: a Player, a principal and, when the page knows it, the Card's Buyback Price. */
export interface PreflightRequest {
  player: string;
  principal: string | bigint;
  /** The Card's Buyback Price, USDC base units. Without it the share limit and the allowance are not checked. */
  price?: string | bigint;
  /**
   * The Card the Player means to deposit. Without it nothing about the Card's kind is checked; with a programmable NFT, the
   * checks of the real path that need no Custody and no Quote run: pNFTs switched on, Collector Crypt's collection, the
   * rule set and its reviewed revision.
   */
  card?: string;
}

export type PreflightOutcome = { ok: true; totals: AttestTotals } | Extract<AttestOutcome, { ok: false }>;

/**
 * A dry run of every check that needs no Loan and no Quote, in the order of the real path and through the same code, so a
 * Player who would be refused learns it before the Deposit. It signs nothing, stores nothing and fetches no blockhash.
 * It is a courtesy, never a gate: `attestDraw` keeps all its own checks.
 */
export async function preflightDraw(
  request: PreflightRequest,
  deps: Pick<
    AttestDeps,
    "chain" | "allowedPlayers" | "allowance" | "pnft" | "legacy" | "alert" | "hashClock"
  >,
): Promise<PreflightOutcome> {
  let player: Address;
  try {
    player = address(String(request?.player));
  } catch {
    return refuse("invalid-request", "player is not an address");
  }
  const principal = wholeNumber(request.principal);
  if (principal === null || principal <= 0n)
    return refuse("invalid-request", "principal must be a whole number above zero");
  const price = request.price === undefined ? undefined : wholeNumber(request.price);
  if (price === null) return refuse("invalid-request", "price is not a whole number");

  let config: Config;
  try {
    config = await deps.chain.getConfig();
  } catch (error) {
    return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
  }
  const totals = totalsOf(config);
  const result = (outcome: Extract<AttestOutcome, { ok: false }>): PreflightOutcome => ({
    ...outcome,
    totals,
  });
  const offList = playerRefusal(deps.allowedPlayers, player);
  if (offList) return result(refuse(offList.reason, offList.message));
  const closed = configRefusal(config);
  if (closed) return result(refuse(closed.reason, closed.message));
  if (request.card !== undefined) {
    let card: Address;
    try {
      card = address(String(request.card));
    } catch {
      return refuse("invalid-request", "card is not an address");
    }
    try {
      const account = await deps.chain.getAccount(card);
      if (account?.owner === TOKEN_PROGRAM_ADDRESS) {
        // After the Deposit the Card is in its Custody and the Player's own account is empty, so a borrow that is resumed
        // (the Draw failed, the page was closed) is judged by the Custody's holding, as the real Draw is. Before it, by the
        // Player's own. The chain decides which: a Deposited Loan of this Player.
        const [loanAddress] = await findKasorPda("loan", card);
        const loan = await deps.chain.getLoan(loanAddress);
        const resumed =
          (loan?.standard === STANDARD_PNFT || loan?.standard === STANDARD_LEGACY) &&
          loan.state === LoanState.Deposited &&
          loan.player === player;
        const [custody] = await findKasorPda("custody", card);
        const input = resumed
          ? { card, custody, ccProgram: config.ccProgram }
          : { card, player, ccProgram: config.ccProgram };
        // The kind comes from the Loan when there is one, else from what the Token Metadata says.
        const legacy = loan ? loan.standard === STANDARD_LEGACY : await isLegacyKind(deps.chain, card);
        const refusal = legacy ? await legacyRefusal(deps, input) : await pnftRefusal(deps, input);
        if (refusal) return result(refusal);
      } else if (account?.owner !== CORE_PROGRAM) {
        return result(
          refuse("unsupported-standard", "This Card's kind is not one this service lends against."),
        );
      }
    } catch (error) {
      return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
    }
  }
  if (price !== undefined) {
    const refusal = await checkAllowance(deps, {
      policy: config.ccPolicy,
      quote: { price: price.toString() },
    });
    if (refusal) return result(refusal);
  }
  let poolFunds: bigint | undefined;
  try {
    poolFunds = await readPoolFunds(deps.chain, config);
  } catch (error) {
    return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
  }
  const sized = drawSizeRefusal({ limits: config.limits, totals, principal, price });
  const tooBig = sized ? drawRefusal(sized) : poolRefusal(principal, poolFunds);
  if (tooBig) return result(refuse(tooBig.reason, tooBig.message));
  return { ok: true, totals };
}

const PNFT_REFUSALS: Record<PnftProblem, Refusal> = {
  "metadata-unreadable": {
    reason: "card-not-a-pnft",
    message: "The Card's Token Metadata could not be read, so it cannot be lent against.",
  },
  "not-a-pnft": { reason: "card-not-a-pnft", message: "The Card is not a programmable NFT." },
  "not-collector-crypts": {
    reason: "card-not-collector-crypts",
    message: "The Card is not in Collector Crypt's verified programmable NFT collection.",
  },
  "rule-set-not-allowed": {
    reason: "rule-set-not-allowed",
    message: "The Card's transfer rules are not the Metaplex Foundation's, so it cannot be lent against.",
  },
  "rule-set-revision-unreviewed": {
    reason: "rule-set-revision-unreviewed",
    message:
      "The rules that govern this Card's transfers changed since we last reviewed them, so no loan is made against Cards of this kind until they are reviewed again.",
  },
  "not-in-custody": { reason: "card-not-in-custody", message: "The Card is not held by its Custody." },
  encumbered: {
    reason: "card-encumbered",
    message: "The Card in the Custody is locked or has a delegate, so it could not be sold or returned.",
  },
};

const PNFT_OFF = refuse(
  "pnft-not-enabled",
  "This service does not lend against programmable NFTs on this network yet.",
);
const LEGACY_OFF = refuse(
  "legacy-not-enabled",
  "This service does not lend against legacy NFT Cards on this network yet.",
);

type PnftDeps = Pick<AttestDeps, "chain" | "pnft" | "alert" | "hashClock">;
type LegacyDeps = Pick<AttestDeps, "chain" | "legacy" | "alert" | "hashClock">;

const HASH_KEPT_SECS = 300;
/**
 * What was read of a deployed `cc_buyback`, kept for a few minutes so a Draw or a preflight does not read the whole program
 * each time. Keyed by what does not change between requests (the program and the hash it is compared with), because the web
 * builds its gate object per request. Only a successful read is kept: a failed one is tried again at the next call.
 */
const programHashes = new Map<string, { at: number; hash: string }>();

/** Forgets what was read of `cc_buyback`; only the tests need it. */
export function resetProgramHashCacheForTests() {
  programHashes.clear();
}

/**
 * Whether the deployed `cc_buyback` is the program the pNFT and legacy Settles were tested against: `yes`, `no` (a different program) or
 * `unknown` (it could not be read). No alert; the caller decides what to do with each.
 */
async function ccBuybackState(
  deps: Pick<AttestDeps, "chain" | "hashClock">,
  ccProgram: Address,
  expectedHash: string | undefined,
): Promise<"yes" | "no" | "unknown"> {
  if (expectedHash === undefined) return "yes";
  const now = deps.hashClock?.() ?? Date.now() / 1_000;
  const cacheKey = `${ccProgram}:${expectedHash}`;
  let kept: { at: number; hash: string } | undefined = programHashes.get(cacheKey);
  if (kept && !(now - kept.at >= 0 && now - kept.at <= HASH_KEPT_SECS)) kept = undefined;
  if (!kept) {
    try {
      kept = { at: now, hash: await readProgramHash((a) => deps.chain.getAccount(a), ccProgram) };
      programHashes.set(cacheKey, kept);
    } catch {
      return "unknown";
    }
  }
  return kept.hash === expectedHash ? "yes" : "no";
}

/**
 * Whether a Draw of a kind that depends on the tested `cc_buyback` may be signed as far as `cc_buyback` goes. The Bot sells
 * nothing for such a Card while the program differs, so no new one is lent against meanwhile; unreadable counts as different,
 * and either raises an alert.
 */
async function ccBuybackAsTested(
  deps: Pick<AttestDeps, "chain" | "alert" | "hashClock">,
  ccProgram: Address,
  setting: { ccBuybackHash?: string } | "off",
  kind: "pNFT" | "legacy NFT",
): Promise<boolean> {
  const state = await ccBuybackState(deps, ccProgram, setting === "off" ? undefined : setting.ccBuybackHash);
  if (state === "yes") return true;
  if (setting === "off") return false;
  const kept = state === "no" ? programHashes.get(`${ccProgram}:${setting.ccBuybackHash}`) : undefined;
  const text =
    kept === undefined
      ? `Kasor: the deployed cc_buyback program could not be read, so no ${kind} Draw is signed: the Bot would not be known to sell it.`
      : `Kasor: the deployed cc_buyback program (SHA-256 ${kept?.hash}) is not the one the ${kind} Settle was tested against (${setting.ccBuybackHash}). No new ${kind} Draw is signed until the layout is re-checked and CC_BUYBACK_PROGRAM_HASH is updated.`;
  Promise.resolve()
    .then(() => deps.alert?.({ event: "cc-buyback-changed", text }))
    .catch(() => undefined);
  return false;
}

/**
 * Every check on a programmable NFT that needs no Loan and no Quote, in one place for the Draw and for the preflight: the
 * service is switched on for pNFTs, the Metadata is Collector Crypt's verified pNFT collection with no rule set or the
 * Foundation one, the rule set's latest revision is the reviewed one, and, when the Card is meant to be in a Custody, that
 * the Custody holds it cleanly. A rule set at an unreviewed revision also raises an alert. Throws when the chain cannot be read.
 */
async function pnftRefusal(
  deps: PnftDeps,
  input: { card: Address; custody?: Address; player?: Address; ccProgram: Address },
): Promise<Extract<AttestOutcome, { ok: false }> | null> {
  if (deps.pnft === "off") return PNFT_OFF;
  if (!(await ccBuybackAsTested(deps, input.ccProgram, deps.pnft, "pNFT"))) return PNFT_OFF;
  const { chain } = deps;
  const metadataAddress = await findPnftMetadataAddress(input.card);
  const decide = (problem: PnftProblem, detail: string) => {
    if (problem === "rule-set-revision-unreviewed") {
      const text = `Kasor: a pNFT Card (${input.card}) was refused because ${detail}. Cards of this kind are refused until the rule set is reviewed and the reviewed revision is raised.`;
      Promise.resolve()
        .then(() => deps.alert?.({ event: "rule-set-revision-unreviewed", text }))
        .catch(() => undefined);
    }
    if (input.player && problem === "not-in-custody")
      return refuse(
        "card-not-held",
        "The Card is not in your wallet's own token account, so it cannot be deposited from here.",
      );
    if (input.player && problem === "encumbered")
      return refuse(
        "card-encumbered",
        "The Card is locked or has a delegate in your wallet, for example while it is listed for sale. Take it off the listing first.",
      );
    const refusal = PNFT_REFUSALS[problem];
    return refuse(refusal.reason, refusal.message);
  };
  const metadata = readPnftMetadata(input.card, await chain.getAccount(metadataAddress));
  if (!metadata.ok) return decide(metadata.problem, metadata.detail);
  const ruleSet = metadata.ruleSet === null ? null : await chain.getAccount(metadata.ruleSet);
  const revision = checkRuleSetRevision(metadata.ruleSet, ruleSet, deps.pnft.reviewedRuleSetRevision);
  if (!revision.ok) return decide(revision.problem, revision.detail);
  const holder = input.custody ?? input.player;
  if (holder) {
    const holding = await custodyHolding(holder, input.card);
    const [token, record] = await Promise.all([
      chain.getAccount(holding.token),
      chain.getAccount(holding.record),
    ]);
    const held = await readCustodyHolding({ card: input.card, custody: holder, token, record });
    if (!held.ok) return decide(held.problem, held.detail);
  }
  return null;
}

const LEGACY_REFUSALS: Record<LegacyProblem, Refusal> = {
  "metadata-unreadable": {
    reason: "card-not-a-legacy-nft",
    message: "The Card's Token Metadata could not be read, so it cannot be lent against.",
  },
  "not-a-legacy-nft": {
    reason: "card-not-a-legacy-nft",
    message: "The Card is not a plain Token Metadata NFT of the kind this service lends against.",
  },
  "not-collector-crypts": {
    reason: "card-not-collector-crypts",
    message: "The Card is not in Collector Crypt's verified collection.",
  },
  "not-in-custody": { reason: "card-not-in-custody", message: "The Card is not held by its Custody." },
  frozen: {
    reason: "card-encumbered",
    message: "The Card's token account is frozen, so it could not be sold or returned.",
  },
  encumbered: {
    reason: "card-encumbered",
    message:
      "The Card in the Custody has a delegate or a close authority, so it could not be sold or returned.",
  },
};

/**
 * Every check on a legacy NFT that needs no Loan and no Quote, for the Draw and the preflight: the service is switched on for
 * legacy Cards, the deployed `cc_buyback` is the tested one, the Metadata is a plain `NonFungible` of Collector Crypt's
 * verified collection, and the holder (the Custody, or the Player before the Deposit) keeps it in an unfrozen token account
 * with no delegate and no close authority. Throws when the chain cannot be read.
 */
async function legacyRefusal(
  deps: LegacyDeps,
  input: { card: Address; custody?: Address; player?: Address; ccProgram: Address },
): Promise<Extract<AttestOutcome, { ok: false }> | null> {
  if (deps.legacy === "off") return LEGACY_OFF;
  if (!(await ccBuybackAsTested(deps, input.ccProgram, deps.legacy, "legacy NFT"))) return LEGACY_OFF;
  const { chain, alert } = deps;
  const decide = (problem: LegacyProblem, detail: string) => {
    if (problem === "frozen" && input.custody) {
      const text = `Kasor: the Card ${input.card} was refused because ${detail} in Custody. Token Metadata may have changed it; a person must look.`;
      Promise.resolve()
        .then(() => alert?.({ event: "legacy-card-frozen", text }))
        .catch(() => undefined);
    }
    if (input.player && problem === "not-in-custody")
      return refuse(
        "card-not-held",
        "The Card is not in your wallet's own token account, so it cannot be deposited from here.",
      );
    if (input.player && (problem === "frozen" || problem === "encumbered"))
      return refuse(
        "card-encumbered",
        "The Card is frozen or has a delegate in your wallet, for example while it is listed for sale. Take it off the listing first.",
      );
    const refusal = LEGACY_REFUSALS[problem];
    return refuse(refusal.reason, refusal.message);
  };
  const metadata = readLegacyMetadata(
    input.card,
    await chain.getAccount(await findPnftMetadataAddress(input.card)),
  );
  if (!metadata.ok) return decide(metadata.problem, metadata.detail);
  const holder = (input.custody ?? input.player) as Address;
  const expectedAddress = await findPnftTokenAddress(holder, input.card);
  const held = readLegacyHolding({
    card: input.card,
    holder,
    expectedAddress,
    token: await chain.getAccount(expectedAddress),
  });
  if (!held.ok) return decide(held.problem, held.detail);
  return null;
}

/** Whether a mint's Token Metadata says `NonFungible` (a legacy Card) rather than a programmable NFT; unreadable counts as not. */
async function isLegacyKind(chain: Chain, card: Address): Promise<boolean> {
  const metadata = await chain.getAccount(await findPnftMetadataAddress(card));
  const facts = metadata ? decodePnftMetadata(metadata.data) : null;
  return facts?.mint === card && facts.tokenStandard === TOKEN_STANDARD_NON_FUNGIBLE;
}

async function attest(
  rawRequest: AttestRequest,
  deps: AttestDeps,
  seen: { totals?: AttestTotals },
): Promise<AttestOutcome> {
  const parsed = parseRequest(rawRequest);
  if ("error" in parsed) return refuse("invalid-request", parsed.error);
  const { card, player, principal, termsVersion, maxFee, minDeadline, quote, email, swap, split } = parsed;
  if (email !== undefined && deps.emails === "off") {
    return refuse("email-unavailable", "This service keeps no email addresses; leave the address out.");
  }
  if (termsVersion !== TERMS_VERSION) {
    return refuse(
      "terms-version-unsupported",
      `This service builds terms version ${TERMS_VERSION}; the request accepted version ${termsVersion}.`,
    );
  }
  const now = (deps.now ?? (() => BigInt(Math.floor(Date.now() / 1_000))))();

  const [[loanAddress], [custody]] = await Promise.all([
    findKasorPda("loan", card),
    findKasorPda("custody", card),
  ]);

  let read: Awaited<ReturnType<typeof readChain>>;
  try {
    read = await readChain(deps.chain, { loanAddress, card, player });
  } catch (error) {
    return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
  }
  const { config, loan, cardAccount, token } = read;
  seen.totals = totalsOf(config);
  // The list is the release gate: a wallet off it is refused here, after the Config was read and before anything about
  // the Loan, the Card or Collector Crypt is looked at, and the refusal still shows the totals.
  const offList = playerRefusal(deps.allowedPlayers, player);
  if (offList) return refuse(offList.reason, offList.message);

  if (!loan) {
    // A mint with no Loan on a network whose program has no pNFT instructions: say so plainly instead of "deposit it first".
    if (cardAccount?.owner === TOKEN_PROGRAM_ADDRESS) {
      if (deps.pnft === "off" || deps.legacy === "off") {
        // One kind or both are off: the Token Metadata says which kind this mint is, and that kind's switch decides.
        let legacyKind: boolean;
        try {
          legacyKind = await isLegacyKind(deps.chain, card);
        } catch (error) {
          return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
        }
        if (legacyKind && deps.legacy === "off") return LEGACY_OFF;
        if (!legacyKind && deps.pnft === "off") return PNFT_OFF;
      }
    }
    return refuse("loan-not-found", "No Loan exists for this Card: deposit it first.");
  }
  if (loan.standard === STANDARD_PNFT && deps.pnft === "off") return PNFT_OFF;
  if (loan.standard === STANDARD_LEGACY && deps.legacy === "off") return LEGACY_OFF;
  if (loan.standard !== STANDARD_CORE && loan.standard !== STANDARD_PNFT && loan.standard !== STANDARD_LEGACY)
    return refuse("unsupported-standard", "This Card's kind is not one this service lends against.");
  if (loan.state !== LoanState.Deposited)
    return refuse("loan-already-drawn", "This Loan has already been drawn.");
  if (loan.player !== player)
    return refuse("not-the-loans-player", "The Card was deposited by another Player.");
  const closed = configRefusal(config);
  if (closed) return refuse(closed.reason, closed.message);
  if (config.attestor !== deps.attestor.address) {
    return refuse(
      "not-the-configured-attestor",
      "This service's key is not the Attestor named in the Config.",
    );
  }
  const pnft = loan.standard === STANDARD_PNFT;
  const legacy = loan.standard === STANDARD_LEGACY;
  const held =
    pnft || legacy
      ? null
      : cardAccount && cardAccount.owner === CORE_PROGRAM
        ? parseCoreAsset(cardAccount.data)
        : null;
  if (pnft || legacy) {
    let refusal: Extract<AttestOutcome, { ok: false }> | null;
    try {
      const input = { card, custody, ccProgram: config.ccProgram };
      refusal = legacy ? await legacyRefusal(deps, input) : await pnftRefusal(deps, input);
    } catch (error) {
      return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
    }
    if (refusal) return refusal;
  } else if (!held || held.holder !== custody) {
    return refuse("card-not-in-custody", "The Card is not held by its Custody.");
  }
  if (!token.exists)
    return refuse("player-usdc-account-missing", "The Player has no USDC account to receive the principal.");
  let bet: SwapPlan | undefined;
  if (swap) {
    let planned: SwapPlan | SwapRefusal;
    try {
      planned = await planSwap(deps.chain, deps.pm, { swap, player, usdcMint: config.usdcMint, now });
    } catch (error) {
      return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
    }
    if ("reason" in planned) return refuse(planned.reason, planned.message);
    bet = planned;
  }
  let seat: SeatRequest | undefined;
  if (split) {
    let checked: Awaited<ReturnType<typeof checkSeat>>;
    try {
      checked = await checkSeat(deps.chain, { ...split, player, principal, now });
    } catch (error) {
      return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
    }
    if ("reason" in checked) return refuse(checked.reason, checked.message);
    seat = checked;
  }

  const window = await deps.cc.buybackWindow(card);
  if (window.kind === "busy")
    return unavailable("collector-crypt-busy", "the Collector Crypt request queue is full");
  if (window.kind === "unreachable") return unavailable("collector-crypt-unreachable", window.detail);
  if (window.kind === "no-buyback")
    return refuse("no-buyback", "Collector Crypt offers no buyback for this Card.");
  const windowEnd = window.windowEnd;

  const minLifetime = deps.quoteMinLifetimeSecs ?? BigInt(QUOTE_MIN_LIFETIME_SECS);
  if (BigInt(quote.expiresAt) - now < minLifetime) {
    return refuse(
      "quote-expired",
      "The Quote expires too soon to sign and send: ask Collector Crypt for a new one.",
    );
  }
  // One function decides whether a Quote is for this Custody and Card; the Bot uses it before it forfeits on a Quote.
  if (!quoteIsForCustody(quote, { ccProgram: config.ccProgram, usdcMint: config.usdcMint, custody, card })) {
    return refuse(
      "quote-does-not-match",
      "The Quote is not Collector Crypt's offer for this Card's Custody.",
    );
  }

  // Collector Crypt's name for the Card's kind is not covered by the Quote's signature, so it is only a sanity check: a Quote
  // that names another kind is not for this Card.
  if (legacy && quote.standard !== undefined && quote.standard !== QUOTE_STANDARD_LEGACY) {
    return refuse(
      "quote-does-not-match",
      `The Quote says it is for a "${quote.standard}" Card, not a legacy NFT: ask Collector Crypt for a new Quote.`,
    );
  }

  // A pNFT or legacy Settle refuses a memo over 100 bytes, so a Card drawn against such a Quote could not be sold or forfeited-for-sale.
  if ((pnft || legacy) && new TextEncoder().encode(quote.memo).length > PNFT_SETTLE_MEMO_MAX_LEN) {
    return refuse(
      "quote-memo-too-long",
      `The Quote's memo is over ${PNFT_SETTLE_MEMO_MAX_LEN} bytes, so this Card could not be sold back: ask Collector Crypt for a new Quote.`,
    );
  }

  if (deps.allowance !== "off") {
    const refusal = await checkAllowance(deps, { policy: config.ccPolicy, quote });
    if (refusal) return refusal;
  }

  const price = BigInt(quote.price);
  const plan = planDraw({
    limits: drawLimitsOf(config.limits),
    totals: totalsOf(config),
    request: { principal, windowEnd, minDeadline, maxFee },
    quote: { price, expiresAt: BigInt(quote.expiresAt) },
    now,
  });
  const refused = (r: Refusal) => refuse(r.reason, r.message);
  if (!plan.ok && !SIZE_AND_FEE.has(plan.error)) return refused(drawRefusal(plan));
  let poolFunds: bigint | undefined;
  try {
    poolFunds = await readPoolFunds(deps.chain, config);
  } catch (error) {
    return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
  }
  if (!plan.ok && plan.error !== "FeeAboveMax") return refused(drawRefusal(plan));
  const short = poolRefusal(principal, poolFunds);
  if (short) return refused(short);
  if (!plan.ok) return refused(drawRefusal(plan));
  const { fee, deadline } = plan;

  const lifetime = await deps.chain.getLatestBlockhash().catch(() => null);
  if (!lifetime) return unavailable("chain-unreachable", "could not get a blockhash");

  const playerSigner = createNoopSigner(player);
  const drawInputs = {
    player: playerSigner,
    attestor: deps.attestor,
    card,
    ccPolicy: config.ccPolicy,
    usdcMint: config.usdcMint,
    playerToken: token.address,
    expectedLoanNumber: loan.loanNumber,
    termsVersion,
    maxFee,
    minDeadline,
    principal,
    quote,
    windowEnd,
    ...(bet || seat ? { computeUnitLimit: BUNDLE_COMPUTE_UNIT_LIMIT } : {}),
  };
  const drawInstructions = legacy
    ? await getDrawLegacyInstructions(drawInputs)
    : pnft
      ? await getDrawPnftInstructions(drawInputs)
      : await getDrawInstructions({
          ...drawInputs,
          collection: (held as NonNullable<typeof held>).collection,
          poolToken: await findPoolTokenAddress(config.usdcMint),
        });
  const instructions = bet
    ? [
        ...drawInstructions,
        ...(await getPmSwapInstructions({
          player,
          market: bet.market,
          side: bet.side,
          amountIn: principal,
          minOutput: bet.minOutput,
          create: bet.create,
        })),
      ]
    : seat
      ? [...drawInstructions, await joinInstruction(seat, player, principal, config.usdcMint)]
      : drawInstructions;
  // A pNFT or legacy Draw is compressed with our own table alone: neither fits in a packet otherwise.
  const drawTables = pnft || legacy ? deps.pnftLookupTables : deps.lookupTables;
  const tables = bet ? { ...drawTables, [bet.table.address]: bet.table.addresses } : drawTables;
  const unsigned = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(playerSigner, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      (m) => appendTransactionMessageInstructions(instructions, m),
      (m) => (tables ? compressTransactionMessageUsingAddressLookupTables(m, tables) : m),
    ),
  );
  try {
    assertIsTransactionWithinSizeLimit(unsigned);
  } catch {
    if (seat)
      return refuse(
        "split-too-large",
        "The borrow and this seat do not fit in one approval, so nothing is borrowed.",
      );
    if (bet)
      return refuse(
        "swap-too-large",
        "The borrow and this bet do not fit in one approval, so nothing is borrowed for it. Pick another market.",
      );
    return refuse(
      "draw-too-large",
      "The Draw does not fit in one transaction; a Quote with a shorter memo is needed.",
    );
  }
  // The bytes about to be signed are checked by the one function the browser runs on the same transaction.
  const verdict = await verifyDrawTransaction(unsigned, {
    ...(legacy
      ? { standard: STANDARD_LEGACY }
      : pnft
        ? { standard: STANDARD_PNFT }
        : { collection: (held as NonNullable<typeof held>).collection }),
    player,
    attestor: deps.attestor.address,
    card,
    ccPolicy: config.ccPolicy,
    usdcMint: config.usdcMint,
    principal,
    expectedLoanNumber: loan.loanNumber,
    termsVersion,
    maxFee,
    minDeadline,
    windowEnd,
    quote: expectedQuote(quote),
    lookupTables: tables ?? {},
    ...(bet ? { swap: { market: bet.market, side: bet.side, minOutput: bet.minOutput } } : {}),
    ...(seat ? { split: seat } : {}),
  });
  if (!verdict.ok) throw new Error(`refusing to sign: ${verdict.field}: ${verdict.detail}`);

  const [signatures] = await deps.attestor.signTransactions([unsigned]);
  const signature = signatures?.[deps.attestor.address];
  if (!signature) throw new Error("the Attestor's signer returned no signature");
  // The address waits as pending under this signature, which is in the transaction the Player signs and nowhere else:
  // only the Bot finding that exact transaction on chain for the Loan makes it active.
  if (email !== undefined && deps.emails !== "off") {
    try {
      await deps.emails.put({
        email,
        player,
        card,
        loanNumber: loan.loanNumber,
        attestorSignature: getBase58Decoder().decode(signature),
        createdAt: Number(now),
        state: "pending",
      });
    } catch {
      return unavailable("email-store-unavailable", "the email store could not be written");
    }
  }
  const signed = { ...unsigned, signatures: { ...unsigned.signatures, [deps.attestor.address]: signature } };

  return {
    ok: true,
    transaction: getBase64Decoder().decode(getTransactionEncoder().encode(signed)),
    blockhash: lifetime.blockhash,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    draw: {
      card,
      custody,
      loan: loanAddress,
      player,
      attestor: deps.attestor.address,
      principal,
      termsVersion,
      maxFee,
      minDeadline,
      fee,
      floor: price,
      windowEnd,
      deadline,
    },
    ...(bet ? { swap: { table: bet.table.address } } : {}),
  };
}

/**
 * Whether a new pNFT Draw could be signed right now, for what the page offers: pNFTs are on, the Foundation rule set's latest
 * revision is the reviewed one, and the deployed `cc_buyback` is the tested one. `no` is a definite refusal (pNFTs off, the
 * revision moved, a different program) and can be kept for a while; `unknown` is a read that failed and should be asked again.
 * It raises no alert; the Draw and the Bot do.
 */
export async function pnftLendable(
  deps: Pick<AttestDeps, "chain" | "pnft" | "hashClock">,
): Promise<"yes" | "no" | "unknown"> {
  if (deps.pnft === "off") return "no";
  try {
    const config = await deps.chain.getConfig();
    const hash = await ccBuybackState(deps, config.ccProgram, deps.pnft.ccBuybackHash);
    if (hash === "no") return "no";
    const account = await deps.chain.getAccount(FOUNDATION_RULE_SET_ADDRESS);
    const revision = checkRuleSetRevision(
      FOUNDATION_RULE_SET_ADDRESS,
      account,
      deps.pnft.reviewedRuleSetRevision,
    );
    if (!revision.ok) return revision.latest === undefined ? "unknown" : "no";
    return hash === "yes" ? "yes" : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Whether new legacy NFT Draws can be made now: the gate is on and the deployed `cc_buyback` is the program the legacy
 * Settle was tested against. `unknown` when the chain could not be read.
 */
export async function legacyLendable(
  deps: Pick<AttestDeps, "chain" | "legacy" | "hashClock">,
): Promise<"yes" | "no" | "unknown"> {
  if (deps.legacy === "off") return "no";
  try {
    const config = await deps.chain.getConfig();
    return await ccBuybackState(deps, config.ccProgram, deps.legacy.ccBuybackHash);
  } catch {
    return "unknown";
  }
}

/** The Player's join_split taking the seat for the whole principal, from the Player's own USDC account. */
async function joinInstruction(seat: SeatRequest, player: Address, principal: bigint, usdcMint: Address) {
  const ata = async (owner: Address) =>
    (await findAssociatedTokenPda({ owner, mint: usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
  return getJoinSplitInstructionAsync({
    player: createNoopSigner(player),
    split: seat.split,
    escrow: await ata(seat.split),
    playerToken: await ata(player),
    usdcMint,
    answer: seat.answer,
    price: principal,
  });
}
