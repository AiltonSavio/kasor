import {
  type Address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  getCompiledTransactionMessageDecoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Transaction,
  type TransactionPartialSigner,
} from "@solana/kit";
import {
  COMPUTE_BUDGET_PROGRAM_ADDRESS,
  getSetComputeUnitLimitInstruction,
  getSetComputeUnitPriceInstruction,
} from "@solana-program/compute-budget";
import { getCreateAssociatedTokenIdempotentInstructionAsync } from "@solana-program/token";
import { decodeNamedRuleSet, findPnftMetadataAddress, TOKEN_METADATA_PROGRAM_ADDRESS } from "./cardMetadata";
import { type CardStandard, cardStandardOf } from "./cardStandard";
import type { CompressedCard, LostCompressedCard } from "./compressed";
import {
  getForfeitCompressedInstructions,
  getForfeitLostCompressedInstructions,
  getReclaimCompressedInstructions,
  getSettleCompressedInstructions,
} from "./compressedLoan";
import { MPL_CORE_PROGRAM_ADDRESS, parseCoreAsset } from "./coreAsset";
import type { CollectorCryptSettleQuote } from "./draw";
import { getForfeitLoanInstruction } from "./forfeit";
import {
  type Config,
  findConfigPda,
  getConfigDecoder,
  getLoanDecoder,
  KASOR_PROGRAM_ADDRESS,
  LOAN_DISCRIMINATOR,
  type Loan,
  LoanState,
} from "./generated";
import {
  getForfeitLegacyInstructions,
  getReclaimLegacyInstructions,
  getSettleLegacyInstructions,
} from "./legacy";
import { type LookupTables, PACKET_LIMIT, transactionSize } from "./lookupTable";
import { SHARED_PACKET_MEMO_MAX_LEN } from "./memo";
import {
  getForfeitPnftInstructions,
  getReclaimPnftInstructions,
  getSettlePnftInstructions,
  policyRentDestination,
} from "./pnft";
import { findKasorPda } from "./pool";
import { getReclaimUndrawnInstruction, getReclaimWithDebtInstruction } from "./reclaim";
import { chooseRuleSet, type RuleSetSimulation } from "./ruleSet";
import { getSettleInstructions } from "./settle";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "./tokenAccount";

export const FORFEIT_COMPUTE_UNIT_LIMIT = 200_000;
/** The most compute units a transaction may use. */
const MAX_COMPUTE_UNITS = 1_400_000;
/** What an Exit that sets no limit of its own (a Core Reclaim) is allowed when instructions run in front of it. */
export const UNBUDGETED_EXIT_COMPUTE_UNITS = 150_000;
/** What the network allows an instruction when the transaction sets no limit. */
const UNITS_PER_UNBUDGETED_INSTRUCTION = 200_000;
const UNSET_TREASURY = "11111111111111111111111111111111";

/** Instructions that run before the Exit in the same transaction: a swap, a claim of winnings. */
export type ExitFirst = {
  /** None of them may be a compute-budget instruction: the builder sets the one budget of the transaction. */
  instructions: Instruction[];
  /** The compute units they need together. Without it, each is allowed what the network gives an unbudgeted instruction. */
  computeUnits?: number;
  /** The price a unit they asked for, in micro-lamports; the whole transaction pays the same priority fee, never more. */
  unitPrice?: bigint;
  /** The lookup tables they are compressed with, already loaded. */
  lookupTables?: LookupTables;
};

/** One Exit of one Loan. The builder reads everything else: the standard, rule set, tables, mint, policy and Treasury. */
export type Exit = {
  card: Address;
  /** The Loan number the caller saw; any other Loan on chain is `loan-changed`. */
  loanNumber: bigint;
  /** Signs, pays the fee and pays for what the Exit creates. The Loan's Player for a Reclaim; anyone for the rest. */
  by: Address;
  first?: ExitFirst;
} & (
  | { kind: "reclaim" }
  | { kind: "settle"; quote: CollectorCryptSettleQuote }
  /**
   * `lostCardOnly`: only the close of a Lost compressed Card (`forfeit_lost_compressed`), refused as `card-not-lost`
   * when the Card read now is not lost. A caller that chose the close without checking for a covering Quote sets it, so
   * a Card back in the Custody is never forfeited in its place.
   */
  | { kind: "forfeit"; lostCardOnly?: true }
);

/** A compiled transaction within the packet limit, with its blockhash lifetime: what a signer accepts. */
export type ExitTransaction = Parameters<TransactionPartialSigner["signTransactions"]>[0][number];

type SimulationFailure = Extract<RuleSetSimulation, { ok: false }>;

/**
 * The rule set the Exit passes. `guessed`: the Metadata's shape could not be placed and this one was found by simulation;
 * with `failedElsewhere` the first candidate failed in a program that says nothing about the rule set, so the Exit is
 * built with it and its failure shows as itself when sent.
 */
export type ExitRuleSet =
  | { kind: "none" }
  | { kind: "named"; ruleSet: Address }
  | { kind: "guessed"; ruleSet: Address | null; failedElsewhere?: SimulationFailure };

/** Our lookup table for the Card standard: in the transaction, loaded but naming nothing the Exit uses, or not loadable. */
export type ExitLookupTable =
  | { state: "used" }
  | { state: "not-needed" }
  | { state: "unloadable"; error?: unknown };

export type ExitNotes = {
  standard: CardStandard;
  ruleSet: ExitRuleSet;
  lookupTable: ExitLookupTable;
  /** The Exit takes the debt from the Player's USDC account: a Reclaim of a drawn Loan. */
  repays: boolean;
};

export type BuiltExit = {
  ok: true;
  /** Version 0, `by` as fee payer, at most `PACKET_LIMIT` bytes, every signature slot empty. */
  transaction: ExitTransaction;
  lastValidBlockHeight: bigint;
  notes: ExitNotes;
};

export type ExitRefusal = {
  ok: false;
  /** Absent when the Loan could not be read or its standard is unknown. */
  standard?: CardStandard;
  detail: string;
  /** The Card's Metadata has a shape that names no rule set this SDK can read, so candidates were being simulated. */
  guessingRuleSet?: true;
} & (
  | {
      reason:
        | "loan-changed"
        | "card-unreadable"
        | "unsupported-standard"
        | "policy-unreadable"
        | "memo-too-long"
        | "treasury-not-set"
        | "card-not-lost";
    }
  | { reason: "cannot-be-moved"; failures: { ruleSet: Address | null; failure: SimulationFailure }[] }
  | { reason: "could-not-check"; cause: unknown; reading: ExitRead }
  | { reason: "does-not-fit"; size: number; lookupTable: ExitLookupTable }
);

/** The read that threw when the network could not be asked. */
export type ExitRead = "loan" | "config" | "card" | "blockhash" | "policy" | "simulation";

export type ExitResult = BuiltExit | ExitRefusal;

/** What building an Exit reads. Each method may throw when the network cannot be asked. */
export interface ExitChain {
  getAccount(address: Address): Promise<{ owner: Address; data: Uint8Array } | null>;
  getLatestBlockhash(): Promise<{ blockhash: Blockhash; lastValidBlockHeight: bigint }>;
  /** Unsigned, signatures not checked. `failedProgram` is the innermost program that failed. */
  simulateTransaction(transaction: Transaction): Promise<RuleSetSimulation>;
  /** Our lookup table for a standard, loaded and checked by the adapter; `null` or a throw when it cannot be loaded. */
  lookupTableFor(standard: CardStandard): Promise<LookupTables | null>;
  /**
   * A compressed Card's leaf and proof from the DAS API, read now (`fetchCompressedCard`); `null` when the API has no live
   * leaf of one moment for it, a throw when the API cannot be asked. A chain without it builds no compressed Exit
   * (`unsupported-standard`).
   */
  compressedCard?(card: Address): Promise<CompressedCard | null>;
  /**
   * A compressed Card read to close its Loan as lost (`fetchLostCompressedCard`): what the tree holds at its leaf when the
   * Custody can never move it again, `"not-lost"` when it can, `null` when the DAS API has no answer of one moment, a
   * throw when it cannot be asked. With it, a Forfeit of a Lost compressed Card closes the Loan without the Card (a Loan
   * never drawn too); without it, that Forfeit is refused as `card-unreadable` or `cannot-be-moved`.
   */
  lostCompressedCard?(card: Address, custody: Address): Promise<LostCompressedCard | "not-lost" | null>;
}

export type ExitCard =
  | { standard: "core"; collection: Address }
  | { standard: "pnft"; metadata: Uint8Array; namesRuleSet: boolean }
  | { standard: "legacy" }
  | { standard: "compressed"; compressed: CompressedCard };

/** The account an Exit reads for a Card: a Core asset itself, a pNFT's or Legacy NFT's Metadata; a compressed Card has none. */
export async function exitCardAddress(card: Address, standard: CardStandard): Promise<Address> {
  return standard === "core" || standard === "compressed" ? card : findPnftMetadataAddress(card);
}

/**
 * Reads a Card as an Exit needs it: a Core asset's Collection, a pNFT's Metadata and whether its shape names a rule set
 * (or none) that this SDK can read, that a Legacy NFT has a Metadata, or a compressed Card's leaf and proof from the DAS API.
 * `null` when the account is missing or is not what the standard says, so a burned Card shows as unreadable.
 */
export async function readExitCard(
  chain: Pick<ExitChain, "getAccount" | "compressedCard">,
  card: Address,
  standard: CardStandard,
): Promise<ExitCard | null> {
  if (standard === "compressed") {
    const compressed = await chain.compressedCard?.(card);
    return compressed ? { standard, compressed } : null;
  }
  const account = await chain.getAccount(await exitCardAddress(card, standard));
  if (standard === "core") {
    const asset = account?.owner === MPL_CORE_PROGRAM_ADDRESS ? parseCoreAsset(account.data) : null;
    return asset ? { standard, collection: asset.collection } : null;
  }
  if (!account || account.owner !== TOKEN_METADATA_PROGRAM_ADDRESS) return null;
  if (standard === "legacy") return { standard };
  const namesRuleSet = decodeNamedRuleSet(account.data).kind !== "unknown";
  return { standard, metadata: account.data, namesRuleSet };
}

class Unread extends Error {
  constructor(
    readonly reading: ExitRead,
    readonly error: unknown,
  ) {
    super(`reading the ${reading} failed`);
  }
}

const reading = <T>(what: ExitRead, read: Promise<T>): Promise<T> =>
  read.catch((error: unknown) => {
    throw new Unread(what, error);
  });

class DoesNotFit extends Error {
  constructor(readonly size: number) {
    super(`the transaction is ${size} bytes, over the ${PACKET_LIMIT}-byte limit`);
  }
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isBudget = (instruction: Instruction) => instruction.programAddress === COMPUTE_BUDGET_PROGRAM_ADDRESS;
const limitIn = (instruction: Instruction): number | undefined =>
  isBudget(instruction) && instruction.data?.[0] === 2 && instruction.data.length >= 5
    ? new DataView(instruction.data.buffer, instruction.data.byteOffset + 1, 4).getUint32(0, true)
    : undefined;

function withOneBudget(first: ExitFirst, rest: Instruction[]): Instruction[] {
  const exitUnits = rest.map(limitIn).find((units) => units !== undefined) ?? UNBUDGETED_EXIT_COMPUTE_UNITS;
  const firstUnits = first.computeUnits ?? UNITS_PER_UNBUDGETED_INSTRUCTION * first.instructions.length;
  const units = Math.min(MAX_COMPUTE_UNITS, firstUnits + exitUnits);
  const microLamports = ((first.unitPrice ?? 0n) * BigInt(firstUnits)) / BigInt(units);
  return [
    getSetComputeUnitLimitInstruction({ units }),
    ...(microLamports > 0n ? [getSetComputeUnitPriceInstruction({ microLamports })] : []),
    ...first.instructions,
    ...rest.filter((instruction) => !isBudget(instruction)),
  ];
}

async function readLoan(chain: ExitChain, card: Address): Promise<Loan | null> {
  const [address] = await findKasorPda("loan", card);
  const account = await chain.getAccount(address);
  if (!account || account.owner !== KASOR_PROGRAM_ADDRESS) return null;
  if (!LOAN_DISCRIMINATOR.every((byte, i) => account.data[i] === byte)) return null;
  try {
    return getLoanDecoder().decode(account.data);
  } catch {
    return null;
  }
}

async function readConfig(chain: ExitChain): Promise<Config> {
  const [address] = await findConfigPda();
  const account = await chain.getAccount(address);
  if (!account || account.owner !== KASOR_PROGRAM_ADDRESS)
    throw new Error(`the Config account ${address} does not exist`);
  return getConfigDecoder().decode(account.data);
}

async function usdcAccountOf(owner: Address, mint: Address): Promise<Address> {
  const [account] = await findAssociatedTokenPda({ owner, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint });
  return account;
}

/**
 * A compressed Card read for a Forfeit as `lostCompressedCard` reads it: the Card lost, `"not-lost"`, or `null` when the
 * DAS API has no answer; `undefined` for a Card of another standard or a chain that reads none.
 */
async function readLost(
  chain: Pick<ExitChain, "lostCompressedCard">,
  card: Address,
  loanStandard: number,
): Promise<LostCompressedCard | "not-lost" | null | undefined> {
  if (cardStandardOf(loanStandard) !== "compressed" || !chain.lostCompressedCard) return undefined;
  const [custody] = await findKasorPda("custody", card);
  return reading("card", chain.lostCompressedCard(card, custody));
}

/**
 * Builds the Exit of a Loan as a compiled, unsigned transaction, or says as data why it cannot be built. Build right
 * before signing and again for every retry: the blockhash is read inside. It throws only for a caller's bug (a
 * compute-budget instruction among `first`).
 */
export async function buildExit(chain: ExitChain, exit: Exit): Promise<ExitResult> {
  const first = exit.first && exit.first.instructions.length > 0 ? exit.first : undefined;
  if (first?.instructions.some(isBudget))
    throw new Error(
      "the instructions to run first carry a compute budget instruction: pass their units and price instead",
    );

  let standard: CardStandard | undefined;
  let guessingRuleSet = false;
  const refuse = <R extends ExitRefusal["reason"]>(
    reason: R,
    detail: string,
    more?: Omit<
      Extract<ExitRefusal, { reason: R }>,
      "ok" | "standard" | "detail" | "guessingRuleSet" | "reason"
    >,
  ) =>
    ({
      ok: false,
      reason,
      detail,
      ...(standard ? { standard } : {}),
      ...(guessingRuleSet ? { guessingRuleSet: true } : {}),
      ...more,
    }) as ExitRefusal;

  // The blockhash (and Config for settle/forfeit, which always need it) do not depend on the Loan, so they are asked
  // alongside it. A reclaim skips Config until the Loan is known to be drawn.
  const lifetimeRead = reading("blockhash", chain.getLatestBlockhash());
  lifetimeRead.catch(() => undefined);
  const configRead = exit.kind === "reclaim" ? undefined : reading("config", readConfig(chain));
  configRead?.catch(() => undefined);
  try {
    const loan = await reading("loan", readLoan(chain, exit.card));
    if (!loan) return refuse("loan-changed", `Card ${exit.card} has no Loan`);
    if (loan.loanNumber !== exit.loanNumber)
      return refuse(
        "loan-changed",
        `the Loan of Card ${exit.card} is number ${loan.loanNumber}, not ${exit.loanNumber}`,
      );
    const drawn = loan.state === LoanState.Drawn;
    if (exit.kind === "reclaim" && exit.by !== loan.player)
      return refuse("loan-changed", `the Loan of Card ${exit.card} belongs to another Player`);
    standard = cardStandardOf(loan.standard);
    const lostRead = exit.kind === "forfeit" ? await readLost(chain, exit.card, loan.standard) : undefined;
    const lost = lostRead && lostRead !== "not-lost" ? lostRead : undefined;
    if (exit.kind === "forfeit" && exit.lostCardOnly && !lost)
      return lostRead === null
        ? refuse("card-unreadable", `the DAS API has no answer for compressed Card ${exit.card}`)
        : refuse("card-not-lost", `Card ${exit.card} is not a Lost compressed Card now`);
    if (exit.kind !== "reclaim" && !drawn && !lost)
      return refuse("loan-changed", `the Loan of Card ${exit.card} is not drawn`);

    if (!standard)
      return refuse("unsupported-standard", `the Loan of Card ${exit.card} is of standard ${loan.standard}`);
    const known: CardStandard = standard;
    if (standard === "compressed" && !chain.compressedCard)
      return refuse("unsupported-standard", "this chain reads no compressed Card from the DAS API");
    if (exit.kind === "settle" && standard !== "core") {
      const bytes = new TextEncoder().encode(exit.quote.memo).length;
      if (bytes > SHARED_PACKET_MEMO_MAX_LEN)
        return refuse(
          "memo-too-long",
          `the Quote's memo is ${bytes} bytes, over the ${SHARED_PACKET_MEMO_MAX_LEN}-byte limit of a pNFT, Legacy NFT or compressed Settle`,
        );
    }

    const needsConfig = exit.kind !== "reclaim" || drawn;
    const [config, card, ourTable, lifetime] = await Promise.all([
      needsConfig ? (configRead ?? reading("config", readConfig(chain))) : undefined,
      lost ? undefined : reading("card", readExitCard(chain, exit.card, standard)),
      chain.lookupTableFor(standard).then(
        (tables): { tables: LookupTables } | { error?: unknown } => (tables ? { tables } : {}),
        (error: unknown) => ({ error }),
      ),
      lifetimeRead,
    ]);
    if (exit.kind === "forfeit" && drawn && config?.treasury === UNSET_TREASURY)
      return refuse("treasury-not-set", "the Config names no Treasury");
    if (!lost && !card)
      return refuse("card-unreadable", `Card ${exit.card} is missing or is not a ${standard} Card`);
    if (card?.standard === "compressed") {
      const [custody] = await findKasorPda("custody", exit.card);
      if (card.compressed.owner !== custody)
        return refuse("card-unreadable", `the Custody no longer holds compressed Card ${exit.card}`);
      if (card.compressed.locked)
        return refuse("cannot-be-moved", `compressed Card ${exit.card} is frozen or not transferable`, {
          failures: [],
        });
    }

    let rentDestination: Address | undefined;
    if (exit.kind === "settle" && (card?.standard === "pnft" || card?.standard === "legacy") && config) {
      const policy = await reading("policy", chain.getAccount(config.ccPolicy));
      if (!policy || policy.owner !== config.ccProgram)
        return refuse("policy-unreadable", "the policy account could not be read");
      try {
        rentDestination = policyRentDestination(policy.data);
      } catch (error) {
        return refuse("policy-unreadable", describe(error));
      }
    }

    const by = createNoopSigner(exit.by);
    const usdcMint = config?.usdcMint;
    const repay =
      drawn && usdcMint ? { usdcMint, playerUsdc: await usdcAccountOf(exit.by, usdcMint) } : undefined;
    const settlesOwnLoan = exit.kind === "settle" && exit.by === loan.player && usdcMint !== undefined;
    const playerDestination = settlesOwnLoan ? await usdcAccountOf(exit.by, usdcMint) : undefined;
    const prelude = settlesOwnLoan
      ? [
          await getCreateAssociatedTokenIdempotentInstructionAsync({
            payer: by,
            owner: exit.by,
            mint: usdcMint,
          }),
        ]
      : [];
    const expectedLoanNumber = exit.loanNumber;

    const exitInstructions = async (ruleSet: Address | null): Promise<Instruction[]> => {
      if (lost) {
        if (!config) throw new Error("the Config was not read");
        return getForfeitLostCompressedInstructions({
          caller: by,
          player: loan.player,
          lost,
          usdcMint: config.usdcMint,
          expectedLoanNumber,
        });
      }
      if (!card) throw new Error("the Card was not read");
      if (exit.kind === "reclaim") {
        if (card.standard === "pnft")
          return getReclaimPnftInstructions({
            player: by,
            payer: by,
            card: exit.card,
            ruleSet,
            expectedLoanNumber,
            repay,
          });
        if (card.standard === "legacy")
          return getReclaimLegacyInstructions({
            player: by,
            payer: by,
            card: exit.card,
            expectedLoanNumber,
            repay,
          });
        if (card.standard === "compressed")
          return getReclaimCompressedInstructions({
            player: by,
            payer: by,
            card: card.compressed,
            expectedLoanNumber,
            repay,
          });
        const common = { player: by, card: exit.card, collection: card.collection, expectedLoanNumber };
        return [
          repay
            ? await getReclaimWithDebtInstruction({ ...common, usdcMint: repay.usdcMint })
            : await getReclaimUndrawnInstruction(common),
        ];
      }
      if (!config) throw new Error("the Config was not read");
      const common = {
        caller: by,
        player: loan.player,
        card: exit.card,
        usdcMint: config.usdcMint,
        expectedLoanNumber,
      };
      if (exit.kind === "forfeit") {
        const forfeit = { ...common, treasury: config.treasury };
        if (card.standard === "pnft") return getForfeitPnftInstructions({ ...forfeit, ruleSet });
        if (card.standard === "legacy") return getForfeitLegacyInstructions(forfeit);
        if (card.standard === "compressed")
          return getForfeitCompressedInstructions({ ...forfeit, card: card.compressed });
        return [
          getSetComputeUnitLimitInstruction({ units: FORFEIT_COMPUTE_UNIT_LIMIT }),
          await getForfeitLoanInstruction({ ...forfeit, collection: card.collection }),
        ];
      }
      const settle = { ...common, ccPolicy: config.ccPolicy, playerDestination, quote: exit.quote };
      if (card.standard === "core") return getSettleInstructions({ ...settle, collection: card.collection });
      if (card.standard === "compressed")
        return getSettleCompressedInstructions({ ...settle, card: card.compressed });
      if (!rentDestination) throw new Error("the Rent destination was not read");
      const sale = { ...settle, payer: by, rentDestination };
      return card.standard === "pnft"
        ? getSettlePnftInstructions({ ...sale, ruleSet })
        : getSettleLegacyInstructions(sale);
    };

    const ourTables = "tables" in ourTable ? ourTable.tables : undefined;
    const lookupTables = { ...first?.lookupTables, ...ourTables };
    let lookupTable: ExitLookupTable = ourTables
      ? { state: "not-needed" }
      : { state: "unloadable", ...("error" in ourTable ? { error: ourTable.error } : {}) };
    const compile = async (ruleSet: Address | null): Promise<ExitTransaction> => {
      const rest = [...prelude, ...(await exitInstructions(ruleSet))];
      const message = pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayer(exit.by, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
        (m) => appendTransactionMessageInstructions(first ? withOneBudget(first, rest) : rest, m),
        (m) => compressTransactionMessageUsingAddressLookupTables(m, lookupTables),
      );
      const transaction = compileTransaction(message);
      if (ourTables) {
        const compiled = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
        const lookups = "addressTableLookups" in compiled ? (compiled.addressTableLookups ?? []) : [];
        const used = lookups.some((lookup) => lookup.lookupTableAddress in ourTables);
        lookupTable = { state: used ? "used" : "not-needed" };
      }
      const size = transactionSize(transaction);
      if (size > PACKET_LIMIT) throw new DoesNotFit(size);
      return transaction as ExitTransaction;
    };
    const done = (transaction: ExitTransaction, ruleSet: ExitRuleSet): BuiltExit => ({
      ok: true,
      transaction,
      lastValidBlockHeight: lifetime.lastValidBlockHeight,
      notes: { standard: known, ruleSet, lookupTable, repays: exit.kind === "reclaim" && drawn },
    });

    try {
      if (card?.standard !== "pnft") return done(await compile(null), { kind: "none" });
      guessingRuleSet = !card.namesRuleSet;
      const choice = await chooseRuleSet(exit.card, compile, {
        readMetadata: async () => card.metadata,
        simulate: (transaction) => chain.simulateTransaction(transaction),
      });
      switch (choice.kind) {
        case "named":
          return done(
            choice.built,
            choice.ruleSet ? { kind: "named", ruleSet: choice.ruleSet } : { kind: "none" },
          );
        case "guessed":
          return done(choice.built, { kind: "guessed", ruleSet: choice.ruleSet });
        case "failed-elsewhere":
          return done(choice.built, {
            kind: "guessed",
            ruleSet: choice.ruleSet,
            failedElsewhere: choice.failure,
          });
        case "cannot-be-moved":
          return refuse(
            "cannot-be-moved",
            `Token Metadata or Auth Rules refused every rule set tried for Card ${exit.card}`,
            { failures: choice.failures },
          );
        case "could-not-check":
          return refuse("could-not-check", describe(choice.error), {
            cause: choice.error,
            reading: "simulation",
          });
        case "no-metadata":
          return refuse("card-unreadable", `Card ${exit.card} has no Metadata`);
      }
    } catch (error) {
      if (error instanceof DoesNotFit)
        return refuse("does-not-fit", error.message, { size: error.size, lookupTable });
      throw error;
    }
  } catch (error) {
    if (error instanceof Unread)
      return refuse("could-not-check", describe(error.error), { cause: error.error, reading: error.reading });
    throw error;
  }
}

/**
 * Signs a built Exit with the signers given and throws, naming the address, when a signature the transaction needs is
 * still missing: a key holder never broadcasts a half-signed Exit.
 */
export async function signExit<T extends ExitTransaction>(
  built: { transaction: T },
  signers: readonly TransactionPartialSigner[],
): Promise<T> {
  let { transaction } = built;
  for (const signer of signers) {
    if (!(signer.address in transaction.signatures)) continue;
    const [signatures] = await signer.signTransactions([transaction]);
    transaction = { ...transaction, signatures: { ...transaction.signatures, ...signatures } };
  }
  const missing = Object.entries(transaction.signatures)
    .filter(([, signature]) => signature === null)
    .map(([address]) => address);
  if (missing.length > 0) throw new Error(`the Exit is not signed by ${missing.join(", ")}: it was not sent`);
  return transaction;
}
