import {
  type CardStandard,
  COLLECTOR_CRYPT_CORE_COLLECTION,
  COLLECTOR_CRYPT_TREE,
  type CompressedCard,
  cardStandardOf,
  coreCollectionFrozen,
  decodePnftMetadata,
  FOUNDATION_RULE_SET_ADDRESS,
  findKasorPda,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  holdsNoAccount,
  type Loan,
  LoanState,
  TOKEN_STANDARD_NON_FUNGIBLE,
} from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { chainUnreachable, refuse } from "./attest-outcome";
import type { AttestDeps, AttestOutcome, RefusalReason } from "./attestor";
import type { Chain, RawAccount } from "./chain";
import { CORE_PROGRAM, parseCoreAsset } from "./core";
import { type LegacyProblem, readLegacyHolding, readLegacyMetadata } from "./legacy-asset";
import {
  checkRuleSetRevision,
  custodyHolding,
  type PnftProblem,
  readCustodyHolding,
  readPnftMetadata,
} from "./pnft-asset";
import { readProgramHash } from "./program-hash";

type Refusal = { reason: RefusalReason; message: string };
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
const COMPRESSED_OFF = refuse(
  "compressed-not-enabled",
  "This service does not lend against compressed Cards on this network yet.",
);

type Holding = { card: Address; holder: Address; deposited: boolean };

const HASH_KEPT_SECS = 300;
const programHashes = new Map<string, { at: number; hash: string }>();

export function resetProgramHashCacheForTests() {
  programHashes.clear();
}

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

async function ccBuybackAsTested(
  deps: Pick<AttestDeps, "chain" | "alert" | "hashClock">,
  ccProgram: Address,
  setting: { ccBuybackHash?: string },
  kind: "pNFT" | "legacy NFT" | "compressed",
): Promise<boolean> {
  const state = await ccBuybackState(deps, ccProgram, setting.ccBuybackHash);
  if (state === "yes") return true;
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

async function pnftRefusal(
  deps: CardDeps,
  input: Holding,
  reviewedRevision: number,
): Promise<Failure | null> {
  const { chain } = deps;
  const metadataAddress = await findPnftMetadataAddress(input.card);
  const decide = (problem: PnftProblem, detail: string) => {
    if (problem === "rule-set-revision-unreviewed") {
      const text = `Kasor: a pNFT Card (${input.card}) was refused because ${detail}. Cards of this kind are refused until the rule set is reviewed and the reviewed revision is raised.`;
      Promise.resolve()
        .then(() => deps.alert?.({ event: "rule-set-revision-unreviewed", text }))
        .catch(() => undefined);
    }
    if (!input.deposited && problem === "not-in-custody")
      return refuse(
        "card-not-held",
        "The Card is not in your wallet's own token account, so it cannot be deposited from here.",
      );
    if (!input.deposited && problem === "encumbered")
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
  const revision = checkRuleSetRevision(metadata.ruleSet, ruleSet, reviewedRevision);
  if (!revision.ok) return decide(revision.problem, revision.detail);
  const { holder } = input;
  const holding = await custodyHolding(holder, input.card);
  const [token, record] = await Promise.all([
    chain.getAccount(holding.token),
    chain.getAccount(holding.record),
  ]);
  const held = await readCustodyHolding({ card: input.card, custody: holder, token, record });
  if (!held.ok) return decide(held.problem, held.detail);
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

async function legacyRefusal(deps: CardDeps, input: Holding): Promise<Failure | null> {
  const { chain, alert } = deps;
  const decide = (problem: LegacyProblem, detail: string) => {
    if (problem === "frozen" && input.deposited) {
      const text = `Kasor: the Card ${input.card} was refused because ${detail} in Custody. Token Metadata may have changed it; a person must look.`;
      Promise.resolve()
        .then(() => alert?.({ event: "legacy-card-frozen", text }))
        .catch(() => undefined);
    }
    if (!input.deposited && problem === "not-in-custody")
      return refuse(
        "card-not-held",
        "The Card is not in your wallet's own token account, so it cannot be deposited from here.",
      );
    if (!input.deposited && (problem === "frozen" || problem === "encumbered"))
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
  const { holder } = input;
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

/**
 * Whether an address with no account is a compressed Card, to name it. With compressed Cards off this only words a refusal,
 * so an RPC that answers no DAS call reads as "no": it is not taken for the network being down.
 */
async function discoverLeaf(deps: CardDeps, card: Address): Promise<CompressedCard | null> {
  const read = deps.chain.compressedCard?.(card);
  if (!read) return null;
  return deps.compressed === "off" ? read.catch(() => null) : read;
}

function compressedRefusal(deps: CardDeps, input: Holding, leaf: CompressedCard): Failure | null {
  const { holder } = input;
  if (leaf.tree !== COLLECTOR_CRYPT_TREE || leaf.collection !== COLLECTOR_CRYPT_CORE_COLLECTION)
    return refuse("card-not-collector-crypts", "The Card is not in Collector Crypt's tree and collection.");
  if (leaf.owner !== holder)
    return !input.deposited
      ? refuse("card-not-held", "The Card is not in your wallet, so it cannot be deposited from here.")
      : refuse("card-not-in-custody", "The Card is not held by its Custody.");
  if (leaf.delegate !== holder || leaf.locked) {
    if (input.deposited && leaf.locked) {
      const text = `Kasor: the compressed Card ${input.card} was refused because it is frozen or non-transferable in Custody. Collector Crypt may have locked it; a person must look.`;
      Promise.resolve()
        .then(() => deps.alert?.({ event: "compressed-card-locked", text }))
        .catch(() => undefined);
    }
    return refuse(
      "card-encumbered",
      !input.deposited
        ? "The Card is frozen or has a delegate in your wallet, for example while it is listed for sale. Take it off the listing first."
        : "The Card in the Custody is frozen, locked or has a delegate, so it could not be sold or returned.",
    );
  }
  if (BigInt(leaf.leaf.index) !== BigInt(leaf.leaf.nonce))
    return refuse(
      "unsupported-standard",
      "The Card's leaf is not at its own index, which this service cannot lend against.",
    );
  return null;
}

/**
 * Why no Card of Core collection `collection` can be lent against now, or null: Collector Crypt's freeze delegate has
 * frozen the whole collection, which no Card's own account or leaf shows and the Draw does not read. MPL Core and
 * Bubblegum then refuse every Exit until it is thawed, so the Pool would lend against a Card nobody can sell or return.
 */
async function frozenCollectionRefusal(
  chain: Chain,
  collection: Address,
): Promise<Extract<AttestOutcome, { ok: false }> | null> {
  const account = await chain.getAccount(collection);
  const frozen = account?.owner === CORE_PROGRAM ? coreCollectionFrozen(account.data) : null;
  if (frozen === false) return null;
  return refuse(
    "card-encumbered",
    frozen
      ? "Collector Crypt has frozen every Card of this collection for now, so none can be borrowed against."
      : "The Card's collection could not be read, so it cannot be borrowed against now.",
  );
}

async function isLegacyKind(chain: Chain, card: Address): Promise<boolean> {
  const metadata = await chain.getAccount(await findPnftMetadataAddress(card));
  const facts = metadata ? decodePnftMetadata(metadata.data) : null;
  return facts?.mint === card && facts.tokenStandard === TOKEN_STANDARD_NON_FUNGIBLE;
}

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

/**
 * Whether compressed Cards can be lent against now: the switch is on, the chain reads compressed Cards, and the deployed
 * `cc_buyback` is the program the compressed Settle was tested against. "unknown" when that cannot be read.
 */
export async function compressedLendable(
  deps: Pick<AttestDeps, "chain" | "compressed" | "hashClock">,
): Promise<"yes" | "no" | "unknown"> {
  if (deps.compressed === "off" || !deps.chain.compressedCard) return "no";
  try {
    const config = await deps.chain.getConfig();
    return await ccBuybackState(deps, config.ccProgram, deps.compressed.ccBuybackHash);
  } catch {
    return "unknown";
  }
}

type CardDeps = Pick<AttestDeps, "chain" | "pnft" | "legacy" | "compressed" | "alert" | "hashClock">;
type Failure = Extract<AttestOutcome, { ok: false }>;
type Lendable =
  | { standard: "core"; collection: Address }
  | { standard: "compressed"; leaf: CompressedCard }
  | { standard: "legacy" }
  | { standard: "pnft" };
type CardRequest = {
  card: Address;
  player: Address;
  ccProgram: Address;
  signing?: {
    loan: Loan | null;
    custody: Address;
    account: RawAccount | null;
    configFailure: Failure | null;
  };
};

const unsupported = refuse("unsupported-standard", "This Card's kind is not one this service lends against.");

async function classify(
  deps: CardDeps,
  card: Address,
  account: RawAccount | null,
): Promise<CardStandard | undefined> {
  if (account?.owner === CORE_PROGRAM) return "core";
  if (account?.owner === TOKEN_PROGRAM_ADDRESS)
    return (await isLegacyKind(deps.chain, card)) ? "legacy" : "pnft";
  if (holdsNoAccount(account)) return "compressed";
  return undefined;
}

function gate(deps: CardDeps, standard: CardStandard) {
  switch (standard) {
    case "core":
      return { standard } as const;
    case "pnft":
      return deps.pnft === "off"
        ? PNFT_OFF
        : ({ standard, setting: deps.pnft, label: "pNFT", off: PNFT_OFF } as const);
    case "legacy":
      return deps.legacy === "off"
        ? LEGACY_OFF
        : ({ standard, setting: deps.legacy, label: "legacy NFT", off: LEGACY_OFF } as const);
    case "compressed":
      return deps.compressed === "off"
        ? COMPRESSED_OFF
        : ({ standard, setting: deps.compressed, label: "compressed", off: COMPRESSED_OFF } as const);
  }
}

function coreHolding(
  account: RawAccount | null,
  holder: Address,
  deposited: boolean,
): Failure | Extract<Lendable, { standard: "core" }> {
  const asset = account?.owner === CORE_PROGRAM ? parseCoreAsset(account.data) : null;
  if (asset?.holder === holder) return { standard: "core", collection: asset.collection };
  return deposited
    ? refuse("card-not-in-custody", "The Card is not held by its Custody.")
    : refuse("card-not-held", "The Card is not in your wallet, so it cannot be deposited from here.");
}

// A preflight that would already refuse the amount keeps that explanation ahead of a new Card refusal.
type Verdict = Lendable | Failure | { afterSizing: Failure };

async function inspect(deps: CardDeps, { card, player, ccProgram, signing }: CardRequest): Promise<Verdict> {
  const account = signing ? signing.account : await deps.chain.getAccount(card);
  const loan = signing ? signing.loan : await deps.chain.getLoan((await findKasorPda("loan", card))[0]);
  if (signing && !loan) {
    // Without a Deposit the only reason to identify the Card is to name a closed gate.
    if (account?.owner === TOKEN_PROGRAM_ADDRESS && (deps.pnft === "off" || deps.legacy === "off")) {
      const tokenGate = gate(deps, (await isLegacyKind(deps.chain, card)) ? "legacy" : "pnft");
      if ("kind" in tokenGate) return tokenGate;
    }
    if (holdsNoAccount(account) && deps.compressed === "off" && (await discoverLeaf(deps, card)))
      return COMPRESSED_OFF;
    return refuse("loan-not-found", "No Loan exists for this Card: deposit it first.");
  }

  const standard = loan ? cardStandardOf(loan.standard) : await classify(deps, card, account);
  if (!standard) return unsupported;
  // Only an address without a Loan needs DAS to establish whether it names a Card.
  const discovered = !loan && standard === "compressed" ? await discoverLeaf(deps, card) : undefined;
  if (discovered === null) return unsupported;
  const enabled = gate(deps, standard);
  if ("kind" in enabled) return enabled;
  if (loan && loan.state !== LoanState.Deposited)
    return refuse("loan-already-drawn", "This Loan has already been drawn.");
  if (loan && loan.player !== player)
    return refuse("not-the-loans-player", "The Card was deposited by another Player.");
  if (signing?.configFailure) return signing.configFailure;

  const custody = loan ? (signing?.custody ?? (await findKasorPda("custody", card))[0]) : undefined;
  const input = { card, holder: custody ?? player, deposited: !!custody };
  if (enabled.standard === "compressed" && !deps.chain.compressedCard) return COMPRESSED_OFF;
  if (
    enabled.standard !== "core" &&
    !(await ccBuybackAsTested(deps, ccProgram, enabled.setting, enabled.label))
  )
    return enabled.off;
  let result: Lendable;
  if (enabled.standard === "pnft" || enabled.standard === "legacy") {
    const failure =
      enabled.standard === "pnft"
        ? await pnftRefusal(deps, input, enabled.setting.reviewedRuleSetRevision)
        : await legacyRefusal(deps, input);
    if (failure) return failure;
    result = { standard: enabled.standard };
  } else if (enabled.standard === "compressed") {
    const leaf = discovered ?? (await deps.chain.compressedCard?.(card));
    if (!leaf)
      return refuse(
        "card-not-in-custody",
        "The Card could not be read as a compressed Card held by its Custody.",
      );
    const failure = compressedRefusal(deps, input, leaf);
    if (failure) return failure;
    result = { standard: "compressed", leaf };
  } else {
    const held = coreHolding(account, custody ?? player, !!custody);
    if (!("standard" in held)) return signing ? held : { afterSizing: held };
    result = held;
  }
  const collection =
    result.standard === "core"
      ? result.collection
      : result.standard === "compressed"
        ? COLLECTOR_CRYPT_CORE_COLLECTION
        : undefined;
  if (collection) {
    const failure = await frozenCollectionRefusal(deps.chain, collection);
    if (failure) return signing ? failure : { afterSizing: failure };
  }
  return result;
}

export async function cardLendability(deps: CardDeps, request: CardRequest): Promise<Verdict> {
  try {
    return await inspect(deps, request);
  } catch (error) {
    return chainUnreachable(error);
  }
}
