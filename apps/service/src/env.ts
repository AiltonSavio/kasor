import { KASOR_PROGRAM_ADDRESS } from "@kasor/sdk";
import { type Address, address } from "@solana/kit";
import { QUOTE_MIN_LIFETIME_SECS } from "./quote";

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`invalid configuration:\n- ${problems.join("\n- ")}`);
    this.name = "ConfigError";
  }
}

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

  optionalHash(name: string): string | undefined {
    const value = this.raw(name);
    if (value === undefined) return undefined;
    if (!/^[0-9a-fA-F]{64}$/.test(value)) {
      this.problems.push(`${name} must be 64 hexadecimal digits`);
      return undefined;
    }
    return value.toLowerCase();
  }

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
  ccMinGapMs: number;
}

function common(r: Reader): CommonConfig {
  const rpcUrl = r.url("RPC_URL", true) ?? "";
  const programId = r.address("PROGRAM_ID");
  if (programId && programId !== KASOR_PROGRAM_ADDRESS) {
    r.problems.push(`PROGRAM_ID is ${programId} but this build of the SDK targets ${KASOR_PROGRAM_ADDRESS}`);
  }
  return {
    rpcUrl,
    programId,
    ccApiBase: r.url("CC_API_BASE", true) ?? "",
    ccMinGapMs: r.int("CC_MIN_REQUEST_GAP_MS", 1_000, 250, 600_000),
  };
}

export interface AttestorGate {
  allowedPlayers: Address[] | "everyone";
  allowanceTreasury: Address | undefined;
  emailStoreDir: string | undefined;
  pnftRuleSetRevision: number | undefined;
  ccBuybackHash: string | undefined;
  legacyNft: boolean;
  compressedCards: boolean;
}

type LendingStandards = Pick<AttestorGate, "pnftRuleSetRevision" | "legacyNft" | "compressedCards">;

export type TableRule =
  | ({ host: "attestor" | "web" } & LendingStandards)
  | { host: "bot"; pnftRuleSetRevision: number | undefined };

export function tableProblems(
  tables: { pnftLookupTable?: Address; compressedLookupTable?: Address },
  rule: TableRule,
): string[] {
  const problems: string[] = [];
  if (rule.pnftRuleSetRevision !== undefined && !tables.pnftLookupTable) {
    const reason = {
      bot: "the Bot cannot send a pNFT transaction without our own table",
      attestor: "a pNFT Draw does not fit in a transaction without our own table",
      web: "a pNFT transaction does not fit in a packet without our own table",
    }[rule.host];
    problems.push(`PNFT_LOOKUP_TABLE is required when PNFT_REVIEWED_RULE_SET_REVISION is set: ${reason}`);
  }
  if (rule.host === "bot") return problems;
  if (rule.legacyNft && !tables.pnftLookupTable) {
    const unit = rule.host === "web" ? "packet" : "transaction";
    problems.push(
      `PNFT_LOOKUP_TABLE is required when LEGACY_NFT_ENABLED is on: a legacy Settle does not fit in a ${unit} without our own table`,
    );
  }
  if (rule.compressedCards && !tables.compressedLookupTable) {
    const reason =
      rule.host === "web"
        ? "a compressed Settle does not fit in a packet without our own table"
        : "a compressed Draw does not fit in a transaction without our own table";
    problems.push(`COMPRESSED_LOOKUP_TABLE is required when COMPRESSED_CARDS_ENABLED is on: ${reason}`);
  }
  return problems;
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
  if (gate.compressedCards && gate.ccBuybackHash === undefined)
    r.problems.push(
      "CC_BUYBACK_PROGRAM_HASH is required when COMPRESSED_CARDS_ENABLED is on: no compressed Draw is signed while the deployed cc_buyback is not the program the compressed Settle was tested against (pnpm read-program-hash prints it)",
    );
}

function readSwitch(r: Reader, name: string): boolean {
  const value = r.string(name, "off");
  if (value !== "on" && value !== "off") r.problems.push(`${name} must be on or off`);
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
    legacyNft: readSwitch(r, "LEGACY_NFT_ENABLED"),
    compressedCards: readSwitch(r, "COMPRESSED_CARDS_ENABLED"),
  };
}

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
  lookupTable: Address;
  pnftLookupTable: Address | undefined;
  compressedLookupTable: Address | undefined;
  rateLimitPerMinute: number;
  ccMaxQueue: number;
  alertWebhookUrl: string | undefined;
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
    compressedLookupTable: r.optionalAddress("COMPRESSED_LOOKUP_TABLE"),
    rateLimitPerMinute: r.int("ATTESTOR_RATE_LIMIT_PER_MIN", 30, 1, 100_000),
    ccMaxQueue: r.int("CC_MAX_QUEUE", 20, 1, 1_000),
    alertWebhookUrl: r.url("ALERT_WEBHOOK_URL", false),
  };
  r.problems.push(...tableProblems(config, { host: "attestor", ...gate }));
  r.finish();
  return config;
}

export interface BotConfig extends CommonConfig {
  botKeyFile: string;
  lookupTable: Address;
  pnftLookupTable: Address | undefined;
  compressedLookupTable: Address | undefined;
  pnftRuleSetRevision: number | undefined;
  ccBuybackHash: string | undefined;
  discoveryIntervalSecs: number;
  retryBaseSecs: number;
  retryMaxSecs: number;
  graceRetrySecs: number;
  forfeitWhenUnknownAfterSecs: number | undefined;
  stateDir: string;
  emailSender: "logging";
  emailStoreDir: string | undefined;
  confirmTimeoutSecs: number;
  alertWebhookUrl: string | undefined;
  minBotLamports: bigint;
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
    compressedLookupTable: r.optionalAddress("COMPRESSED_LOOKUP_TABLE"),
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
  if (config.pnftLookupTable && config.ccBuybackHash === undefined)
    r.problems.push(
      "CC_BUYBACK_PROGRAM_HASH is required when PNFT_LOOKUP_TABLE is set: the Bot stops sending pNFT and legacy transactions when the deployed cc_buyback is not the program they were tested against (see the README for how to read it)",
    );
  r.problems.push(...tableProblems(config, { host: "bot", pnftRuleSetRevision: config.pnftRuleSetRevision }));
  if (config.compressedLookupTable && config.ccBuybackHash === undefined)
    r.problems.push(
      "CC_BUYBACK_PROGRAM_HASH is required when COMPRESSED_LOOKUP_TABLE is set: the Bot stops sending compressed transactions when the deployed cc_buyback is not the program they were tested against (see the README for how to read it)",
    );
  r.finish();
  return config;
}
