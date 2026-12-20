import {
  BUNDLE_COMPUTE_UNIT_LIMIT,
  buildDraw,
  type CollectorCryptQuote,
  type Config,
  type DrawPlanError,
  type DrawRefusal,
  type DrawRefusalCause,
  drawLimitsOf,
  drawSizeRefusal,
  findKasorPda,
  findPoolTokenAddress,
  getJoinSplitInstructionAsync,
  planDraw,
  quoteStandardName,
  SHARED_PACKET_MEMO_MAX_LEN,
  STANDARD_COMPRESSED,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TERMS_VERSION,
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
import { chainUnreachable, refuse, unavailable } from "./attest-outcome";
import { cardLendability } from "./card-lendability";
import type { CollectorCrypt } from "./cc";
import type { Chain } from "./chain";
import { type EmailStore, isEmail } from "./email";
import { QUOTE_STANDARD_LEGACY } from "./legacy-asset";
import { decodeTokenAccount } from "./pnft-asset";

export { resetProgramHashCacheForTests } from "./program-hash";

import { expectedQuote, parseQuote, QUOTE_MIN_LIFETIME_SECS, quoteIsForCustody } from "./quote";
import { checkSeat, parseSeat, type SeatRequest } from "./split-seat";

const UNSET_TREASURY = "11111111111111111111111111111111";
const _COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";

export interface AttestRequest {
  card: string;
  player: string;
  principal: string | bigint;
  termsVersion: number;
  maxFee: string | bigint;
  minDeadline: string | bigint;
  quote: unknown;
  split?: { split: string; answer: number };
  email?: string;
}

const drawFields = {
  card: true,
  player: true,
  principal: true,
  termsVersion: true,
  maxFee: true,
  minDeadline: true,
  quote: true,
  split: true,
  email: true,
} satisfies Record<keyof AttestRequest, true>;

// Clients may send window hints. Only Collector Crypt determines the Buyback Window.
const ignoredWindowFields = new Set(["windowEnd", "window_end", "buybackExpiresAt"]);

export function hasUnexpectedDrawField(request: object): boolean {
  return Object.keys(request).some((key) => !Object.hasOwn(drawFields, key) && !ignoredWindowFields.has(key));
}

export interface AttestDeps {
  attestor: KeyPairSigner;
  chain: Chain;
  cc: CollectorCrypt;
  now?: () => bigint;
  lookupTables?: Record<Address, Address[]>;
  pnftLookupTables?: Record<Address, Address[]>;
  /** Our compressed table: a compressed Draw does not fit without it. */
  compressedLookupTables?: Record<Address, Address[]>;
  allowance: { treasury: Address } | "off";
  allowedPlayers: readonly Address[] | "everyone";
  emails: EmailStore | "off";
  quoteMinLifetimeSecs?: bigint;
  pnft: { reviewedRuleSetRevision: number; ccBuybackHash?: string } | "off";
  legacy: { ccBuybackHash?: string } | "off";
  compressed: { ccBuybackHash?: string } | "off";
  hashClock?: () => number;
  alert?: (alert: AttestorAlert) => void | Promise<void>;
}

export interface AttestorAlert {
  event:
    | "rule-set-revision-unreviewed"
    | "cc-buyback-changed"
    | "legacy-card-frozen"
    | "compressed-card-locked";
  text: string;
}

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
  | "compressed-not-enabled"
  | "card-not-a-pnft"
  | "card-not-a-legacy-nft"
  | "card-not-collector-crypts"
  | "card-encumbered"
  | "card-not-held"
  | "quote-memo-too-long"
  | "rule-set-not-allowed"
  | "rule-set-revision-unreviewed"
  | "split-unavailable"
  | "split-seat-taken"
  | "split-price"
  | "split-too-large";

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
  windowEnd: bigint;
  deadline: bigint;
}

export interface AttestTotals {
  outstandingPrincipal: bigint;
  forfeitedUnpaid: bigint;
  maxOutstanding: bigint;
}

export type AttestOutcome = (
  | {
      ok: true;
      transaction: string;
      blockhash: string;
      lastValidBlockHeight: bigint;
      draw: DrawSummary;
    }
  | { ok: false; kind: "refused"; reason: RefusalReason; message: string }
  | { ok: false; kind: "unavailable"; reason: UnavailableReason; message: string; detail: string }
) & {
  totals?: AttestTotals;
};

type ParsedRequest = {
  card: Address;
  player: Address;
  principal: bigint;
  termsVersion: number;
  maxFee: bigint;
  minDeadline: bigint;
  quote: CollectorCryptQuote & { treasury?: string; standard?: string };
  email?: string;
  split?: SeatRequest;
};

function wholeNumber(value: unknown): bigint | null {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (typeof value === "string" && /^\d{1,20}$/.test(value)) return BigInt(value);
  return null;
}

function parseRequest(raw: unknown): ParsedRequest | { error: string } {
  const request = raw as Partial<AttestRequest> | null;
  if (!request || typeof request !== "object") return { error: "the request is not an object" };
  if (hasUnexpectedDrawField(request)) return { error: "The request carries a field that is not allowed." };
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
  const split = parseSeat(request.split);
  if (split && "error" in split) return { error: split.error };
  return {
    card,
    player,
    principal,
    termsVersion,
    maxFee,
    minDeadline,
    quote: parsed.quote,
    ...(request.email !== undefined ? { email: request.email } : {}),
    ...(split ? { split } : {}),
  };
}

const ALLOWANCE_WORDS =
  "Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it. Keep and Sell still work.";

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

export function createAttestor(deps: AttestDeps): (input: AttestRequest) => Promise<AttestOutcome> {
  return (input) => attestDraw(input, deps);
}

export async function attestDraw(rawRequest: AttestRequest, deps: AttestDeps): Promise<AttestOutcome> {
  const seen: { totals?: AttestTotals } = {};
  const outcome = await attest(rawRequest, deps, seen);
  return seen.totals ? { ...outcome, totals: seen.totals } : outcome;
}

type Refusal = { reason: RefusalReason; message: string };

function playerRefusal(allowed: AttestDeps["allowedPlayers"], player: Address): Refusal | null {
  if (allowed !== "everyone" && !allowed.includes(player)) {
    return {
      reason: "player-not-allowed",
      message: "This wallet is not on the list of wallets allowed to borrow yet.",
    };
  }
  return null;
}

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

const SIZE_AND_FEE: ReadonlySet<DrawPlanError> = new Set([
  "BelowSmallestDraw",
  "AboveShareLimit",
  "AboveLoanCap",
  "AboveTotalCap",
  "FeeAboveMax",
]);

function poolRefusal(principal: bigint, poolFunds: bigint | undefined): Refusal | null {
  if (poolFunds !== undefined && principal > poolFunds) {
    return {
      reason: "above-pool-funds",
      message: "The Pool does not hold enough USDC to lend this principal.",
    };
  }
  return null;
}

async function readPoolFunds(chain: Chain, config: Config): Promise<bigint | undefined> {
  const account = await chain.getAccount(await findPoolTokenAddress(config.usdcMint));
  return account ? (decodeTokenAccount(account.data)?.amount ?? undefined) : undefined;
}

const totalsOf = (config: Config): AttestTotals => ({
  outstandingPrincipal: config.outstandingPrincipal,
  forfeitedUnpaid: config.forfeitedUnpaid,
  maxOutstanding: config.limits.maxOutstanding,
});

/** A Card screen has a Player and a Card, but no amount or Quote yet. */
export async function checkCard(
  input: { card: Address; player: Address },
  deps: Pick<
    AttestDeps,
    "chain" | "attestor" | "allowedPlayers" | "pnft" | "legacy" | "compressed" | "alert" | "hashClock"
  >,
) {
  const offList = playerRefusal(deps.allowedPlayers, input.player);
  if (offList) return refuse(offList.reason, offList.message);
  const config = await deps.chain.getConfig().catch(() => null);
  if (!config) return chainUnreachable("could not read the Config");
  const closed = configRefusal(config);
  if (closed) return refuse(closed.reason, closed.message);
  if (config.attestor !== deps.attestor.address)
    return refuse(
      "not-the-configured-attestor",
      "This service's key is not the Attestor named in the Config.",
    );
  const verdict = await cardLendability(deps, { ...input, ccProgram: config.ccProgram });
  if ("kind" in verdict) return verdict;
  if ("afterSizing" in verdict) return verdict.afterSizing;
  return { ok: true, standard: verdict.standard } as const;
}

export interface PreflightRequest {
  player: string;
  principal: string | bigint;
  price?: string | bigint;
  card?: string;
}

export type PreflightOutcome = { ok: true; totals: AttestTotals } | Extract<AttestOutcome, { ok: false }>;

export async function preflightDraw(
  request: PreflightRequest,
  deps: Pick<
    AttestDeps,
    "chain" | "allowedPlayers" | "allowance" | "pnft" | "legacy" | "compressed" | "alert" | "hashClock"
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
    return chainUnreachable(error);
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
  let afterSizing: Extract<AttestOutcome, { ok: false }> | undefined;
  if (request.card !== undefined) {
    let card: Address;
    try {
      card = address(String(request.card));
    } catch {
      return refuse("invalid-request", "card is not an address");
    }
    const verdict = await cardLendability(deps, { card, player, ccProgram: config.ccProgram });
    if ("afterSizing" in verdict) afterSizing = verdict.afterSizing;
    if ("kind" in verdict) return verdict.kind === "unavailable" ? verdict : result(verdict);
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
    return chainUnreachable(error);
  }
  const sized = drawSizeRefusal({ limits: config.limits, totals, principal, price });
  const tooBig = sized ? drawRefusal(sized) : poolRefusal(principal, poolFunds);
  if (tooBig) return result(refuse(tooBig.reason, tooBig.message));
  if (afterSizing) return result(afterSizing);
  return { ok: true, totals };
}

async function attest(
  rawRequest: AttestRequest,
  deps: AttestDeps,
  seen: { totals?: AttestTotals },
): Promise<AttestOutcome> {
  const parsed = parseRequest(rawRequest);
  if ("error" in parsed) return refuse("invalid-request", parsed.error);
  const { card, player, principal, termsVersion, maxFee, minDeadline, quote, email, split } = parsed;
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
    return chainUnreachable(error);
  }
  const { config, loan, cardAccount, token } = read;
  seen.totals = totalsOf(config);
  const offList = playerRefusal(deps.allowedPlayers, player);
  if (offList) return refuse(offList.reason, offList.message);

  const closed = configRefusal(config);
  const configFailure = closed
    ? refuse(closed.reason, closed.message)
    : config.attestor !== deps.attestor.address
      ? refuse("not-the-configured-attestor", "This service's key is not the Attestor named in the Config.")
      : null;
  const eligible = await cardLendability(deps, {
    card,
    player,
    ccProgram: config.ccProgram,
    signing: { loan, account: cardAccount, custody, configFailure },
  });
  if ("kind" in eligible) return eligible;
  if ("afterSizing" in eligible) return eligible.afterSizing;
  if (!loan) throw new Error("A lendable Deposit requires a Loan");
  const pnft = eligible.standard === "pnft";
  const legacy = eligible.standard === "legacy";
  const compressed = eligible.standard === "compressed";
  if (!token.exists)
    return refuse("player-usdc-account-missing", "The Player has no USDC account to receive the principal.");
  let seat: SeatRequest | undefined;
  if (split) {
    let checked: Awaited<ReturnType<typeof checkSeat>>;
    try {
      checked = await checkSeat(deps.chain, { ...split, player, principal, now });
    } catch (error) {
      return chainUnreachable(error);
    }
    if ("reason" in checked) return refuse(checked.reason, checked.message);
    seat = checked;
  }

  const minLifetime = deps.quoteMinLifetimeSecs ?? BigInt(QUOTE_MIN_LIFETIME_SECS);
  if (BigInt(quote.expiresAt) - now < minLifetime) {
    return refuse(
      "quote-expired",
      "The Quote expires too soon to sign and send: ask Collector Crypt for a new one.",
    );
  }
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

  const compressedKind = quoteStandardName("compressed");
  if (compressed && quote.standard !== undefined && quote.standard !== compressedKind) {
    return refuse(
      "quote-does-not-match",
      `The Quote says it is for a "${quote.standard}" Card, not a compressed one: ask Collector Crypt for a new Quote.`,
    );
  }

  if (
    (pnft || legacy || compressed) &&
    new TextEncoder().encode(quote.memo).length > SHARED_PACKET_MEMO_MAX_LEN
  ) {
    return refuse(
      "quote-memo-too-long",
      `The Quote's memo is over ${SHARED_PACKET_MEMO_MAX_LEN} bytes, so this Card could not be sold back: ask Collector Crypt for a new Quote.`,
    );
  }

  const [window, allowanceRefusal, poolResult] = await Promise.all([
    deps.cc.buybackWindow(card),
    deps.allowance !== "off"
      ? checkAllowance(deps, { policy: config.ccPolicy, quote })
      : Promise.resolve(null),
    readPoolFunds(deps.chain, config).then(
      (funds) => ({ ok: true as const, funds }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
  ]);
  if (window.kind === "busy")
    return unavailable("collector-crypt-busy", "the Collector Crypt request queue is full");
  if (window.kind === "unreachable") return unavailable("collector-crypt-unreachable", window.detail);
  if (window.kind === "no-buyback")
    return refuse("no-buyback", "Collector Crypt offers no buyback for this Card.");
  const windowEnd = window.windowEnd;
  if (allowanceRefusal) return allowanceRefusal;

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
  if (!poolResult.ok) return chainUnreachable(poolResult.error);
  const poolFunds = poolResult.funds;
  if (!plan.ok && plan.error !== "FeeAboveMax") return refused(drawRefusal(plan));
  const short = poolRefusal(principal, poolFunds);
  if (short) return refused(short);
  if (!plan.ok) return refused(drawRefusal(plan));
  const { fee, deadline } = plan;

  const lifetime = await deps.chain.getLatestBlockhash().catch(() => null);
  if (!lifetime) return chainUnreachable("could not get a blockhash");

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
    ...(seat ? { computeUnitLimit: BUNDLE_COMPUTE_UNIT_LIMIT } : {}),
  };
  if (compressed && !deps.compressedLookupTables)
    return refuse(
      "draw-too-large",
      "A compressed Card's Draw does not fit in one transaction without our compressed lookup table, which this service has not loaded.",
    );
  const { instructions: drawInstructions, tables } = await buildDraw(drawInputs, eligible, deps);
  const instructions = seat
    ? [...drawInstructions, await joinInstruction(seat, player, principal, config.usdcMint)]
    : drawInstructions;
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
    return refuse(
      "draw-too-large",
      "The Draw does not fit in one transaction; a Quote with a shorter memo is needed.",
    );
  }
  const verdict = await verifyDrawTransaction(unsigned, {
    ...(compressed
      ? { standard: STANDARD_COMPRESSED }
      : legacy
        ? { standard: STANDARD_LEGACY }
        : pnft
          ? { standard: STANDARD_PNFT }
          : { collection: eligible.collection }),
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
    ...(seat ? { split: seat } : {}),
  });
  if (!verdict.ok) throw new Error(`refusing to sign: ${verdict.field}: ${verdict.detail}`);

  const [signatures] = await deps.attestor.signTransactions([unsigned]);
  const signature = signatures?.[deps.attestor.address];
  if (!signature) throw new Error("the Attestor's signer returned no signature");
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
  };
}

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
