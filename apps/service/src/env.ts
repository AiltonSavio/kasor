import { CARD_MARGIN_PROGRAM_ADDRESS } from "@card-margin/sdk";
import { type Address, address } from "@solana/kit";

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`invalid configuration:\n- ${problems.join("\n- ")}`);
  }
}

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

  address(name: string): Address {
    const value = this.required(name);
    try {
      return address(value);
    } catch {
      if (value) this.problems.push(`${name} must be a Solana address`);
      return "" as Address;
    }
  }

  int(name: string, fallback: number, min: number, max: number): number {
    const value = this.raw(name);
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!Number.isInteger(number) || number < min || number > max) {
      this.problems.push(`${name} must be a whole number from ${min} to ${max}`);
      return fallback;
    }
    return number;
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

export interface AttestorConfig extends CommonConfig {
  attestorKeyFile: string;
  host: string;
  port: number;
  quoteMinLifetimeSecs: bigint;
  /** The lookup table the Draw is built on. */
  lookupTable: Address;
  rateLimitPerMinute: number;
  ccMaxQueue: number;
  /** Collector Crypt's USDC treasury account to read the buyback allowance from; undefined when the check is off. */
  allowanceTreasury: Address | undefined;
  /** Players the Attestor signs for; empty means everyone (`ALLOWED_PLAYERS`, comma separated). The release gate. */
  allowedPlayers: Address[];
  /** Directory that keeps the optional email of a Draw (`EMAIL_STORE_DIR`); undefined means no email is accepted. */
  emailStoreDir: string | undefined;
}

export function loadAttestorConfig(env: Env): AttestorConfig {
  const r = new Reader(env);
  const check = r.string("CC_ALLOWANCE_CHECK", "on");
  if (check !== "on" && check !== "off") r.problems.push("CC_ALLOWANCE_CHECK must be on or off");
  const treasuryText = check === "off" ? undefined : r.address("CC_TREASURY_ACCOUNT");
  const config = {
    ...common(r),
    attestorKeyFile: r.required("ATTESTOR_KEY_FILE"),
    host: r.string("ATTESTOR_HTTP_HOST", "127.0.0.1"),
    port: r.int("ATTESTOR_HTTP_PORT", 8787, 1, 65_535),
    quoteMinLifetimeSecs: BigInt(r.int("QUOTE_MIN_LIFETIME_SECS", 60, 0, 600)),
    lookupTable: r.address("LOOKUP_TABLE"),
    rateLimitPerMinute: r.int("ATTESTOR_RATE_LIMIT_PER_MIN", 30, 1, 100_000),
    ccMaxQueue: r.int("CC_MAX_QUEUE", 20, 1, 1_000),
    allowanceTreasury: treasuryText || undefined,
    allowedPlayers: r.addressList("ALLOWED_PLAYERS"),
    emailStoreDir: r.string("EMAIL_STORE_DIR", "") || undefined,
  };
  r.finish();
  return config;
}

export interface BotConfig extends CommonConfig {
  botKeyFile: string;
  lookupTable: Address;
  discoveryIntervalSecs: number;
  retryBaseSecs: number;
  retryMaxSecs: number;
  graceRetrySecs: number;
  forfeitApiGraceSecs: number;
  /** Directory of the optional emails kept at the Draw, shared with the Attestor; undefined means none are sent. */
  emailStoreDir: string | undefined;
  confirmTimeoutSecs: number;
  alertWebhookUrl: string | undefined;
  /** Below this balance the Bot logs a warning at start and after each failed send. */
  minBotLamports: bigint;
  /** Simulate instead of sending (`DRY_RUN=1`). */
  dryRun: boolean;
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
    discoveryIntervalSecs,
    retryBaseSecs,
    retryMaxSecs,
    graceRetrySecs: r.int("GRACE_RETRY_SECS", 21_600, 600, 604_800),
    forfeitApiGraceSecs: r.int("FORFEIT_API_GRACE_SECS", 86_400, 600, 604_800),
    emailStoreDir: r.string("EMAIL_STORE_DIR", "") || undefined,
    confirmTimeoutSecs: r.int("CONFIRM_TIMEOUT_SECS", 60, 10, 600),
    alertWebhookUrl: r.url("ALERT_WEBHOOK_URL", false),
    dryRun: r.string("DRY_RUN", "") === "1",
    minBotLamports: BigInt(r.int("BOT_MIN_LAMPORTS", 50_000_000, 0, 10_000_000_000)),
  };
  r.finish();
  return config;
}
