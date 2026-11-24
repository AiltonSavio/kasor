import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  type CollectorCryptQuote,
  findCardMarginPda,
  findPoolTokenAddress,
  getDrawInstructionDataDecoder,
  getDrawInstructions,
  LoanState,
  TERMS_VERSION,
} from "@card-margin/sdk";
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
  getBase64Encoder,
  getTransactionEncoder,
  type KeyPairSigner,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Transaction,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { readTokenAllowance } from "./allowance";
import type { CollectorCrypt } from "./cc";
import type { Chain } from "./chain";
import { CORE_PROGRAM, parseCoreAsset } from "./core";
import { type EmailStore, isEmail } from "./email";
import { ED25519_PROGRAM, ed25519Message, parseQuote, quoteDigest } from "./quote";
import { decodeV0Message, resolveAccounts } from "./transaction";

const UNSET_TREASURY = "11111111111111111111111111111111";
const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const BPS = 10_000n;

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
   * Collector Crypt's USDC treasury account, the one `cc_buyback` pays a Settle from as a delegate. When set, the Attestor
   * reads its delegate and delegated amount before co-signing and refuses a Draw the allowance could not pay. Leave it
   * out to switch the check off.
   */
  allowance: { treasury: Address } | "off";
  /** The release gate, required so it cannot be left out: the Players the Attestor signs for, or `everyone` on purpose. A list, even an empty one, is a list. */
  allowedPlayers: readonly Address[] | "everyone";
  /** Where the optional email of a Draw is kept; `off` refuses a request that carries an address. Required. */
  emails: EmailStore | "off";
  /** A Quote must have this long left, so the Player has time to sign and send. Default 60. */
  quoteMinLifetimeSecs?: bigint;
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
  | "treasury-not-set"
  | "above-total-cap-forfeited-principal"
  | "player-not-allowed"
  | "email-unavailable"
  | "buyback-allowance-too-low"
  | "buyback-allowance-unavailable"
  | "terms-version-unsupported"
  | "fee-above-max"
  | "deadline-below-min"
  | "draw-too-large";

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
    }
  | { ok: false; kind: "refused"; reason: RefusalReason; message: string }
  /** `detail` is for the service's own log: it can hold an RPC URL, so the HTTP wrapper does not send it. */
  | { ok: false; kind: "unavailable"; reason: UnavailableReason; message: string; detail: string }
) & {
  /** What the cap check read, present whenever the Config could be read, so a refusal shows both totals. */
  totals?: AttestTotals;
};

const refuse = (reason: RefusalReason, message: string): AttestOutcome => ({
  ok: false,
  kind: "refused",
  reason,
  message,
});
const unavailable = (reason: UnavailableReason, detail: string): AttestOutcome => ({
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
  quote: CollectorCryptQuote & { treasury?: string };
  email?: string;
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
  return {
    card,
    player,
    principal,
    termsVersion,
    maxFee,
    minDeadline,
    quote: parsed.quote,
    ...(request.email !== undefined ? { email: request.email } : {}),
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
  deps: AttestDeps,
  input: { policy: Address; quote: CollectorCryptQuote & { treasury?: string } },
): Promise<AttestOutcome | null> {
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

async function attest(
  rawRequest: AttestRequest,
  deps: AttestDeps,
  seen: { totals?: AttestTotals },
): Promise<AttestOutcome> {
  const parsed = parseRequest(rawRequest);
  if ("error" in parsed) return refuse("invalid-request", parsed.error);
  const { card, player, principal, termsVersion, maxFee, minDeadline, quote, email } = parsed;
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
    findCardMarginPda("loan", card),
    findCardMarginPda("custody", card),
  ]);

  let read: Awaited<ReturnType<typeof readChain>>;
  try {
    read = await readChain(deps.chain, { loanAddress, card, player });
  } catch (error) {
    return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
  }
  const { config, loan, cardAccount, token } = read;
  seen.totals = {
    outstandingPrincipal: config.outstandingPrincipal,
    forfeitedUnpaid: config.forfeitedUnpaid,
    maxOutstanding: config.limits.maxOutstanding,
  };
  // The list is the release gate: a wallet off it is refused here, after the Config was read and before anything about
  // the Loan, the Card or Collector Crypt is looked at, and the refusal still shows the totals.
  if (deps.allowedPlayers !== "everyone" && !deps.allowedPlayers.includes(player)) {
    return refuse("player-not-allowed", "This wallet is not on the list of wallets allowed to borrow yet.");
  }

  if (!loan) return refuse("loan-not-found", "No Loan exists for this Card: deposit it first.");
  if (loan.state !== LoanState.Deposited)
    return refuse("loan-already-drawn", "This Loan has already been drawn.");
  if (loan.player !== player)
    return refuse("not-the-loans-player", "The Card was deposited by another Player.");
  if (config.paused) return refuse("paused", "New Draws are paused.");
  if (config.treasury === UNSET_TREASURY) {
    return refuse(
      "treasury-not-set",
      "The Config names no Treasury yet, so no Draw can be forfeited to one.",
    );
  }
  if (config.attestor !== deps.attestor.address) {
    return refuse(
      "not-the-configured-attestor",
      "This service's key is not the Attestor named in the Config.",
    );
  }
  const held = cardAccount && cardAccount.owner === CORE_PROGRAM ? parseCoreAsset(cardAccount.data) : null;
  if (!held || held.holder !== custody)
    return refuse("card-not-in-custody", "The Card is not held by its Custody.");
  if (!token.exists)
    return refuse("player-usdc-account-missing", "The Player has no USDC account to receive the principal.");

  const window = await deps.cc.buybackWindow(card);
  if (window.kind === "busy")
    return unavailable("collector-crypt-busy", "the Collector Crypt request queue is full");
  if (window.kind === "unreachable") return unavailable("collector-crypt-unreachable", window.detail);
  if (window.kind === "no-buyback")
    return refuse("no-buyback", "Collector Crypt offers no buyback for this Card.");
  const windowEnd = window.windowEnd;

  const minLifetime = deps.quoteMinLifetimeSecs ?? 60n;
  if (BigInt(quote.expiresAt) - now < minLifetime) {
    return refuse(
      "quote-expired",
      "The Quote expires too soon to sign and send: ask Collector Crypt for a new one.",
    );
  }
  const message = ed25519Message(Buffer.from(getBase64Encoder().encode(quote.ed25519Instruction.data)));
  const digest = quoteDigest({
    ccProgram: config.ccProgram,
    seller: custody,
    asset: card,
    paymentMint: config.usdcMint,
    quote,
  });
  if (!message || Buffer.compare(Buffer.from(message), Buffer.from(digest)) !== 0) {
    return refuse(
      "quote-does-not-match",
      "The Quote is not Collector Crypt's offer for this Card's Custody.",
    );
  }

  if (deps.allowance !== "off") {
    const refusal = await checkAllowance(deps, { policy: config.ccPolicy, quote });
    if (refusal) return refusal;
  }

  const limits = config.limits;
  if (windowEnd <= now) return refuse("window-ended", "The Buyback Window has ended.");
  if (windowEnd > now + limits.maxWindowSecs) {
    return refuse("window-too-far", "The Buyback Window ends later than the Config accepts.");
  }
  const windowDeadline = windowEnd - limits.windowBufferSecs;
  if (windowDeadline - now < limits.minTimeLeftSecs) {
    return refuse("too-little-time-left", "Too little of the Buyback Window is left for a Loan.");
  }
  const longest = limits.longestLoanSecs.__option === "Some" ? now + limits.longestLoanSecs.value : null;
  const deadline = longest !== null && longest < windowDeadline ? longest : windowDeadline;

  if (deadline < minDeadline) {
    return refuse(
      "deadline-below-min",
      "The Deadline would be earlier than the earliest the Player accepted.",
    );
  }

  const price = BigInt(quote.price);
  if (principal < limits.minDraw)
    return refuse("below-smallest-draw", "The principal is below the smallest Draw.");
  if (principal > (price * BigInt(limits.maxDrawBps)) / BPS) {
    return refuse(
      "above-share-limit",
      "The principal is above the share of the Buyback Price a Draw may take.",
    );
  }
  if (principal > limits.maxLoan)
    return refuse("above-loan-cap", "The principal is above the largest single Loan.");
  if (config.outstandingPrincipal + principal > limits.maxOutstanding) {
    return refuse("above-total-cap", "The Pool's total outstanding would pass its cap.");
  }
  if (config.outstandingPrincipal + config.forfeitedUnpaid + principal > limits.maxOutstanding) {
    return refuse(
      "above-total-cap-forfeited-principal",
      "Principal of forfeited Loans not yet paid back, with the open Loans, would pass the Pool's cap.",
    );
  }
  const fee = (principal * BigInt(limits.feeBps) + BPS - 1n) / BPS;
  if (fee > maxFee) return refuse("fee-above-max", "The fee is higher than the most the Player accepted.");

  const lifetime = await deps.chain.getLatestBlockhash().catch(() => null);
  if (!lifetime) return unavailable("chain-unreachable", "could not get a blockhash");

  const playerSigner = createNoopSigner(player);
  const instructions = await getDrawInstructions({
    player: playerSigner,
    attestor: deps.attestor,
    card,
    collection: held.collection,
    ccPolicy: config.ccPolicy,
    usdcMint: config.usdcMint,
    poolToken: await findPoolTokenAddress(config.usdcMint),
    playerToken: token.address,
    expectedLoanNumber: loan.loanNumber,
    termsVersion,
    maxFee,
    minDeadline,
    principal,
    quote,
    windowEnd,
  });
  const unsigned = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(playerSigner, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      (m) => appendTransactionMessageInstructions(instructions, m),
      (m) =>
        deps.lookupTables ? compressTransactionMessageUsingAddressLookupTables(m, deps.lookupTables) : m,
    ),
  );
  try {
    assertIsTransactionWithinSizeLimit(unsigned);
  } catch {
    return refuse(
      "draw-too-large",
      "The Draw does not fit in one transaction; a Quote with a shorter memo is needed.",
    );
  }
  assertDrawTransaction(unsigned, {
    player,
    attestor: deps.attestor.address,
    card,
    principal,
    expectedLoanNumber: loan.loanNumber,
    termsVersion,
    maxFee,
    minDeadline,
    windowEnd,
    quote,
    lookupTables: deps.lookupTables ?? {},
  });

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
  };
}

/**
 * Throws unless `transaction` is exactly a Draw as built here: the Player pays the fee, three instructions
 * (compute budget, Collector Crypt's Ed25519 verification, `draw`), only `draw` lists the Attestor, the two signers are
 * the Player and the Attestor, and `draw`'s arguments are the ones the Attestor computed. It runs before anything is signed.
 */
export function assertDrawTransaction(
  transaction: Transaction,
  expected: {
    player: Address;
    attestor: Address;
    card: Address;
    principal: bigint;
    expectedLoanNumber: bigint;
    termsVersion: number;
    maxFee: bigint;
    minDeadline: bigint;
    windowEnd: bigint;
    quote: CollectorCryptQuote;
    /** The only lookup tables the transaction may use, with what each holds. */
    lookupTables?: Record<Address, Address[]>;
  },
): void {
  const fail = (what: string): never => {
    throw new Error(`refusing to sign: ${what}`);
  };
  const message = decodeV0Message(transaction.messageBytes);
  const tables = expected.lookupTables ?? {};
  let accounts: Address[];
  try {
    accounts = resolveAccounts(message, tables);
  } catch (error) {
    fail(`${error instanceof Error ? error.message : "a lookup table was not the given one"} (lookup table)`);
    return;
  }
  if (accounts[0] !== expected.player) fail("the fee payer is not the Player");
  const signers = accounts.slice(0, message.header.numSignerAccounts);
  if (signers.length !== 2 || !signers.includes(expected.player) || !signers.includes(expected.attestor)) {
    fail("the signers are not exactly the Player and the Attestor");
  }
  const programs = message.instructions.map((ix) => accounts[ix.programAddressIndex]);
  if (programs.join() !== [COMPUTE_BUDGET_PROGRAM, ED25519_PROGRAM, CARD_MARGIN_PROGRAM_ADDRESS].join()) {
    fail(`the instructions are not compute budget, Ed25519 and draw (found ${programs.join(", ")})`);
  }
  const attestorIndex = accounts.indexOf(expected.attestor);
  const using = message.instructions.flatMap((ix, i) =>
    ix.accountIndices?.includes(attestorIndex) ? [i] : [],
  );
  if (using.join() !== "2") fail("the Attestor is listed outside `draw`");
  const [, verification, draw] = message.instructions;
  const verificationData = Buffer.from(verification?.data ?? []).toString("base64");
  if (
    verificationData !== expected.quote.ed25519Instruction.data ||
    (verification?.accountIndices?.length ?? 0) !== 0
  ) {
    fail("the Ed25519 instruction is not the Quote's own");
  }
  const drawAccounts = (draw?.accountIndices ?? []).map((i) => accounts[i]);
  if (!drawAccounts.includes(expected.card)) fail("`draw` does not name the Card");
  const data = getDrawInstructionDataDecoder().decode(draw?.data ?? new Uint8Array());
  const quote = data.quote;
  const matches =
    data.principal === expected.principal &&
    data.expectedLoanNumber === expected.expectedLoanNumber &&
    data.termsVersion === expected.termsVersion &&
    data.maxFee === expected.maxFee &&
    data.minDeadline === expected.minDeadline &&
    data.windowEnd === expected.windowEnd &&
    data.ed25519IxIndex === 1 &&
    quote.price === BigInt(expected.quote.price) &&
    quote.expiresAt === BigInt(expected.quote.expiresAt) &&
    quote.quoteId === BigInt(expected.quote.quoteId) &&
    quote.destinationOwner === expected.quote.destinationOwner &&
    quote.memo === expected.quote.memo;
  if (!matches) fail("`draw`'s arguments are not the ones computed");
}
