import { CARD_MARGIN_PROGRAM_ADDRESS } from "@card-margin/sdk";
import { type Address, address } from "@solana/kit";
import type { PmSettings } from "./pm-swap";
import { QUOTE_MIN_LIFETIME_SECS } from "./quote";

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`invalid configuration:\n- ${problems.join("\n- ")}`);
    this.name = "ConfigError";
  }
}

/** Whether the email may be switched on. See `Reader.emailStoreDir`. */
export const EMAIL_READY = false;

type Env = Record<string, string | undefined>;

class Reader {
  readonly problems: string[] = [];
  constructor(private readonly env: Env) {}

  private raw(name: string): string | undefined {
    const value = this.env[name]?.trim();
    return value ? value : undefined;
  }

  required(name: string): string {
    const value = this.raw(name);
    if (value === undefined) this.problems.push(`${name} is required`);
    return value ?? "";
  }

  url(name: string, required: boolean): string | undefined {
    const value = required ? this.required(name) : this.raw(name);
    if (!value) return undefined;
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocol");
      return value;
    } catch {
      this.problems.push(`${name} must be an http(s) URL`);
      return undefined;
    }
  }

  /** An address that may be absent; present and malformed is a problem. */
  optionalAddress(name: string): Address | undefined {
    if (this.raw(name) === undefined) return undefined;
    return this.address(name);
  }

  address(name: string): Address {
    const value = this.required(name);
    try {
      return address(value);
    } catch {
      if (value) this.problems.push(`${name} must be a Solana address`);
      return "" as Address;
    }
  }

  /** A SHA-256 as 64 hexadecimal digits, returned in lower case; undefined when the variable is absent. */
  optionalHash(name: string): string | undefined {
    const value = this.raw(name);
    if (value === undefined) return undefined;
    if (!/^[0-9a-fA-F]{64}$/.test(value)) {
      this.problems.push(`${name} must be 64 hexadecimal digits`);
      return undefined;
    }
    return value.toLowerCase();
  }

  /** A whole number in range, or undefined when the variable is absent. */
  optionalInt(name: string, min: number, max: number): number | undefined {
    if (this.raw(name) === undefined) return undefined;
    return this.int(name, min, min, max);
  }

  int(name: string, fallback: number, min: number, max: number): number {
    const value = this.raw(name);
    if (value === undefined) return fallback;
    const number = /^\d+$/.test(value) ? Number(value) : Number.NaN;
    if (!Number.isInteger(number) || number < min || number > max) {
      this.problems.push(`${name} must be a whole number from ${min} to ${max}`);
      return fallback;
    }
    return number;
  }

  /**
   * The release gate: required, and explicit. A comma separated list of wallets, or `*` for everyone. Absent, empty or
   * misspelled stops the start, so a dropped line can never open borrowing.
   */
  allowedPlayers(name: string): Address[] | "everyone" {
    const raw = this.raw(name);
    if (raw === undefined) {
      this.problems.push(`${name} is required: a comma separated list of wallets, or * for everyone`);
      return [];
    }
    if (raw === "*") return "everyone";
    if (raw.includes("*")) {
      this.problems.push(`${name} must be a list of wallets, or the single character * for everyone`);
      return [];
    }
    return this.addressList(name);
  }

  /** Addresses separated by commas; empty or absent gives an empty list. */
  addressList(name: string): Address[] {
    const raw = this.raw(name);
    if (!raw) return [];
    return raw.split(",").flatMap((part) => {
      try {
        return [address(part.trim())];
      } catch {
        this.problems.push(`${name} holds something that is not a Solana address`);
        return [];
      }
    });
  }

  /**
   * The email is off. The code is written and tested, but four things must be done before a store is ever switched on, so
   * setting `EMAIL_STORE_DIR` refuses to start with this message instead of quietly keeping addresses. Turning the email on
   * later means setting `EMAIL_READY` to true here, with its test.
   */
  emailStoreDir(): string | undefined {
    const dir = this.raw("EMAIL_STORE_DIR");
    if (dir === undefined) return undefined;
    if (!EMAIL_READY) {
      this.problems.push(
        "EMAIL_STORE_DIR is set, but the email is not switched on: unset it. It stays off until its open items (exactly one message, the store's upkeep, when the message goes out) are finished",
      );
      return undefined;
    }
    return dir;
  }

  string(name: string, fallback: string): string {
    return this.raw(name) ?? fallback;
  }

  finish() {
    if (this.problems.length > 0) throw new ConfigError(this.problems);
  }
}

export interface CommonConfig {
  rpcUrl: string;
  programId: Address;
  ccApiBase: string;
  /** Least time between two requests to Collector Crypt from this process. */
  ccMinGapMs: number;
}

function common(r: Reader): CommonConfig {
  const rpcUrl = r.url("RPC_URL", true) ?? "";
  const programId = r.address("PROGRAM_ID");
  // The SDK's builders derive every address from its own program id, so the service can only serve that program.
  if (programId && programId !== CARD_MARGIN_PROGRAM_ADDRESS) {
    r.problems.push(
      `PROGRAM_ID is ${programId} but this build of the SDK targets ${CARD_MARGIN_PROGRAM_ADDRESS}`,
    );
  }
  return {
    rpcUrl,
    programId,
    ccApiBase: r.url("CC_API_BASE", true) ?? "",
    ccMinGapMs: r.int("CC_MIN_REQUEST_GAP_MS", 1_000, 250, 600_000),
  };
}

/** The three gates every Attestor must decide about: who may borrow, the buyback allowance check, the email store. */
export interface AttestorGate {
  /** `everyone` only when `ALLOWED_PLAYERS=*`. */
  allowedPlayers: Address[] | "everyone";
  /** Collector Crypt's USDC treasury account to read the buyback allowance from; undefined when the check is off. */
  allowanceTreasury: Address | undefined;
  /** Directory that keeps the optional email of a Draw (`EMAIL_STORE_DIR`); undefined means no email is accepted. */
  emailStoreDir: string | undefined;
  /**
   * `PNFT_REVIEWED_RULE_SET_REVISION`: the revision of the Metaplex Foundation rule set that was reviewed for this cluster
   * (devnet 2, mainnet 8 at the time of review). Absent means programmable NFTs are off: every pNFT Card is refused, which
   * is the setting for a cluster whose program has no pNFT instructions yet.
   */
  pnftRuleSetRevision: number | undefined;
  /**
   * `CC_BUYBACK_PROGRAM_HASH`: SHA-256 of the `cc_buyback` program the pNFT Settle was tested against. Required with the
   * reviewed revision: while the deployed program differs, no new pNFT Draw is signed, because the Bot would not sell it.
   */
  ccBuybackHash: string | undefined;
  /**
   * `LEGACY_NFT_ENABLED` (`on` or `off`, default `off`): whether new Draws against legacy Token Metadata NFT Cards (Loan
   * standard 2) are signed. Off until Collector Crypt's API is seen to quote a legacy Card held by a program address and the
   * production Settle has been simulated with that Quote (ticket 116). Off stops new Draws only: the Bot still settles,
   * and Players still reclaim, every legacy Loan.
   */
  legacyNft: boolean;
}

function requireHashWithRevision(r: Reader, gate: AttestorGate) {
  if (gate.pnftRuleSetRevision !== undefined && gate.ccBuybackHash === undefined)
    r.problems.push(
      "CC_BUYBACK_PROGRAM_HASH is required when PNFT_REVIEWED_RULE_SET_REVISION is set: no pNFT Draw is signed while the deployed cc_buyback is not the program the pNFT Settle was tested against (pnpm read-program-hash prints it)",
    );
  if (gate.legacyNft && gate.ccBuybackHash === undefined)
    r.problems.push(
      "CC_BUYBACK_PROGRAM_HASH is required when LEGACY_NFT_ENABLED is on: no legacy Draw is signed while the deployed cc_buyback is not the program the legacy Settle was tested against (pnpm read-program-hash prints it)",
    );
}

function readLegacyNft(r: Reader): boolean {
  const value = r.string("LEGACY_NFT_ENABLED", "off");
  if (value !== "on" && value !== "off") r.problems.push("LEGACY_NFT_ENABLED must be on or off");
  return value === "on";
}

function readGate(r: Reader): AttestorGate {
  const check = r.string("CC_ALLOWANCE_CHECK", "on");
  if (check !== "on" && check !== "off") r.problems.push("CC_ALLOWANCE_CHECK must be on or off");
  const treasury = check === "off" ? undefined : r.address("CC_TREASURY_ACCOUNT");
  return {
    allowedPlayers: r.allowedPlayers("ALLOWED_PLAYERS"),
    allowanceTreasury: treasury || undefined,
    emailStoreDir: r.emailStoreDir(),
    pnftRuleSetRevision: r.optionalInt("PNFT_REVIEWED_RULE_SET_REVISION", 0, 1_000_000),
    ccBuybackHash: r.optionalHash("CC_BUYBACK_PROGRAM_HASH"),
    legacyNft: readLegacyNft(r),
  };
}

/** The gates from the environment, by the one parser both the HTTP wrapper and the web server use. */
export function loadAttestorGate(env: Env): AttestorGate {
  const r = new Reader(env);
  const gate = readGate(r);
  requireHashWithRevision(r, gate);
  r.finish();
  return gate;
}

export interface AttestorConfig extends CommonConfig, AttestorGate {
  attestorKeyFile: string;
  host: string;
  port: number;
  quoteMinLifetimeSecs: bigint;
  /** The lookup table the Draw is built on. */
  lookupTable: Address;
  /** Our own lookup table for programmable NFTs (`PNFT_LOOKUP_TABLE`): required exactly when they are switched on. */
  pnftLookupTable: Address | undefined;
  rateLimitPerMinute: number;
  ccMaxQueue: number;
  /** Where the Attestor tells a person about a rule set that changed (`ALERT_WEBHOOK_URL`); absent means the log only. */
  alertWebhookUrl: string | undefined;
  /** Our pm-AMM market creator (`PM_CREATOR`) and its markets' lookup table (`PM_LOOKUP_TABLE`): set both to bundle bets. */
  pm: PmSettings | undefined;
}

/** `PM_CREATOR` and `PM_LOOKUP_TABLE`, both or neither: a bet cannot ride with its Draw without the two. */
function readPm(r: Reader): PmSettings | undefined {
  const creator = r.optionalAddress("PM_CREATOR");
  const table = r.optionalAddress("PM_LOOKUP_TABLE");
  if (creator && table) return { creator, table };
  if (creator)
    r.problems.push(
      "PM_LOOKUP_TABLE is required with PM_CREATOR: a bet and its Draw do not fit in one transaction without it",
    );
  if (table)
    r.problems.push(
      "PM_CREATOR is required with PM_LOOKUP_TABLE: it names whose markets a Draw may carry a bet on",
    );
  return undefined;
}

export function loadAttestorConfig(env: Env): AttestorConfig {
  const r = new Reader(env);
  const gate = readGate(r);
  requireHashWithRevision(r, gate);
  const config = {
    ...common(r),
    ...gate,
    attestorKeyFile: r.required("ATTESTOR_KEY_FILE"),
    host: r.string("ATTESTOR_HTTP_HOST", "127.0.0.1"),
    port: r.int("ATTESTOR_HTTP_PORT", 8787, 1, 65_535),
    quoteMinLifetimeSecs: BigInt(r.int("QUOTE_MIN_LIFETIME_SECS", QUOTE_MIN_LIFETIME_SECS, 0, 600)),
    lookupTable: r.address("LOOKUP_TABLE"),
    pnftLookupTable: r.optionalAddress("PNFT_LOOKUP_TABLE"),
    rateLimitPerMinute: r.int("ATTESTOR_RATE_LIMIT_PER_MIN", 30, 1, 100_000),
    ccMaxQueue: r.int("CC_MAX_QUEUE", 20, 1, 1_000),
    alertWebhookUrl: r.url("ALERT_WEBHOOK_URL", false),
    pm: readPm(r),
  };
  if (config.pnftRuleSetRevision !== undefined && !config.pnftLookupTable) {
    r.problems.push(
      "PNFT_LOOKUP_TABLE is required when PNFT_REVIEWED_RULE_SET_REVISION is set: a pNFT Draw does not fit in a transaction without our own table",
    );
  }
  if (config.legacyNft && !config.pnftLookupTable) {
    r.problems.push(
      "PNFT_LOOKUP_TABLE is required when LEGACY_NFT_ENABLED is on: a legacy Settle does not fit in a transaction without our own table",
    );
  }
  r.finish();
  return config;
}

export interface BotConfig extends CommonConfig {
  botKeyFile: string;
  lookupTable: Address;
  /** Our own lookup table for programmable NFTs (`PNFT_LOOKUP_TABLE`); without it a pNFT Loan is alerted, not settled. */
  pnftLookupTable: Address | undefined;
  /** The revision of the Foundation rule set that was reviewed (`PNFT_REVIEWED_RULE_SET_REVISION`): the Bot alerts when the latest differs. */
  pnftRuleSetRevision: number | undefined;
  /** SHA-256 of the `cc_buyback` program the pNFT Settle was tested against (`CC_BUYBACK_PROGRAM_HASH`), lower case hex. */
  ccBuybackHash: string | undefined;
  discoveryIntervalSecs: number;
  retryBaseSecs: number;
  retryMaxSecs: number;
  graceRetrySecs: number;
  /** Unset by default; see `BotSettings.forfeitWhenUnknownAfterSecs`. */
  forfeitWhenUnknownAfterSecs: number | undefined;
  /** Where a Settle that was sent is written down before it is broadcast (`BOT_STATE_DIR`). Required. */
  stateDir: string;
  /** Which sender the email goes through (`EMAIL_SENDER`). Only `logging` exists: it sends nothing. */
  emailSender: "logging";
  /** Directory of the optional emails kept at the Draw, shared with the Attestor; undefined means none are sent. */
  emailStoreDir: string | undefined;
  confirmTimeoutSecs: number;
  alertWebhookUrl: string | undefined;
  /** Below this balance the Bot logs a warning at start and after each failed send. */
  minBotLamports: bigint;
  /** Simulate instead of sending (`DRY_RUN=1`). */
  dryRun: boolean;
}

function readEmailSender(r: Reader): "logging" {
  const sender = r.string("EMAIL_SENDER", "logging");
  if (sender !== "logging") {
    r.problems.push(
      `EMAIL_SENDER ${sender} is not implemented: only "logging" exists, and it sends no email`,
    );
  }
  return "logging";
}

export function loadBotConfig(env: Env): BotConfig {
  const r = new Reader(env);
  const base = common(r);
  const botKeyFile = r.required("BOT_KEY_FILE");
  const lookupTable = r.address("LOOKUP_TABLE");
  const discoveryIntervalSecs = r.int("DISCOVERY_INTERVAL_SECS", 120, 10, 86_400);
  const retryBaseSecs = r.int("RETRY_BASE_SECS", 15, 5, 3_600);
  const retryMaxSecs = r.int("RETRY_MAX_SECS", 300, 5, 86_400);
  if (retryMaxSecs < retryBaseSecs) r.problems.push("RETRY_MAX_SECS must not be below RETRY_BASE_SECS");
  const config = {
    ...base,
    botKeyFile,
    lookupTable,
    pnftLookupTable: r.optionalAddress("PNFT_LOOKUP_TABLE"),
    pnftRuleSetRevision: r.optionalInt("PNFT_REVIEWED_RULE_SET_REVISION", 0, 1_000_000),
    ccBuybackHash: r.optionalHash("CC_BUYBACK_PROGRAM_HASH"),
    discoveryIntervalSecs,
    retryBaseSecs,
    retryMaxSecs,
    graceRetrySecs: r.int("GRACE_RETRY_SECS", 21_600, 600, 604_800),
    stateDir: r.required("BOT_STATE_DIR"),
    emailSender: readEmailSender(r),
    forfeitWhenUnknownAfterSecs: r.optionalInt("FORFEIT_WHEN_UNKNOWN_AFTER_SECS", 3_600, 31_536_000),
    emailStoreDir: r.emailStoreDir(),
    confirmTimeoutSecs: r.int("CONFIRM_TIMEOUT_SECS", 60, 10, 600),
    alertWebhookUrl: r.url("ALERT_WEBHOOK_URL", false),
    dryRun: r.string("DRY_RUN", "") === "1",
    minBotLamports: BigInt(r.int("BOT_MIN_LAMPORTS", 50_000_000, 0, 10_000_000_000)),
  };
  if (config.pnftLookupTable && config.pnftRuleSetRevision === undefined)
    r.problems.push(
      "PNFT_REVIEWED_RULE_SET_REVISION is required when PNFT_LOOKUP_TABLE is set: the Bot alerts when the rule set's latest revision is not the reviewed one",
    );
  if (config.pnftLookupTable && config.ccBuybackHash === undefined)
    r.problems.push(
      "CC_BUYBACK_PROGRAM_HASH is required when PNFT_LOOKUP_TABLE is set: the Bot stops sending pNFT transactions when the deployed cc_buyback is not the program they were tested against (see the README for how to read it)",
    );
  if (config.pnftRuleSetRevision !== undefined && !config.pnftLookupTable)
    r.problems.push(
      "PNFT_LOOKUP_TABLE is required when PNFT_REVIEWED_RULE_SET_REVISION is set: the Bot cannot send a pNFT transaction without our own table",
    );
  r.finish();
  return config;
}
