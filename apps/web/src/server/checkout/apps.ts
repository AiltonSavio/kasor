import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { NETWORKS } from "@/lib/config";

/** An app Kasor registered by hand to offer packs at its deposit: what its window shows and who may read its sessions. */
export type CheckoutApp = {
  id: string;
  name: string;
  /** Where the window may send the Player back: origin and path, any query. */
  returnUrls: string[];
  theme: { accent: string; background: string; text: string };
  /** The packs the window offers, by code, in this order. */
  packs: string[];
  /** The Card is always sold: the window offers no Keep. */
  alwaysSell: boolean;
  /** The token the app takes deposits in, when not USDC: the window shows the sale in it and offers a swap into it. */
  depositToken?: string;
  /** SHA-256 (hex) of the app's server key; the key itself is never stored. */
  keyHash: string;
};

const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
const COLOUR = /^#[0-9a-fA-F]{6}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const USDC_MINTS: readonly string[] = [NETWORKS.devnet.usdcMint, NETWORKS.mainnet.usdcMint];

const text = (v: unknown, max: number) =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max ? v.trim() : undefined;

/** The return address as the window compares it: origin and path, without query or fragment. */
export function returnKey(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "localhost")) return undefined;
    if (u.username || u.password) return undefined;
    return `${u.origin}${u.pathname}`;
  } catch {
    return undefined;
  }
}

export function returnAllowed(app: CheckoutApp, url: string): boolean {
  const key = returnKey(url);
  return key !== undefined && app.returnUrls.some((allowed) => returnKey(allowed) === key);
}

export function keyMatches(app: CheckoutApp, key: string): boolean {
  const given = createHash("sha256").update(key).digest();
  const held = Buffer.from(app.keyHash, "hex");
  return held.length === given.length && timingSafeEqual(held, given);
}

/** Reads the registry file; an entry that is not whole is refused, with its reason, rather than half used. */
export function parseApps(json: unknown): CheckoutApp[] {
  if (!Array.isArray(json)) throw new Error("the checkout apps file is not a list");
  const seen = new Set<string>();
  return json.map((raw, i) => {
    const e = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const fail = (why: string) => new Error(`checkout app ${i}: ${why}`);
    const id = typeof e.id === "string" && ID.test(e.id) ? e.id : undefined;
    if (!id) throw fail("id must be 2 to 40 lowercase letters, digits or dashes");
    if (seen.has(id)) throw fail(`id ${id} is listed twice`);
    seen.add(id);
    const name = text(e.name, 40);
    if (!name) throw fail("name is missing or longer than 40 characters");
    const returnUrls = Array.isArray(e.returnUrls) ? e.returnUrls.filter((u) => typeof u === "string") : [];
    if (returnUrls.length === 0 || returnUrls.some((u) => returnKey(u) === undefined))
      throw fail("returnUrls must be https addresses (http only on localhost)");
    const theme = (typeof e.theme === "object" && e.theme !== null ? e.theme : {}) as Record<string, unknown>;
    if (![theme.accent, theme.background, theme.text].every((c) => typeof c === "string" && COLOUR.test(c)))
      throw fail("theme needs accent, background and text as #rrggbb");
    const packs = Array.isArray(e.packs)
      ? e.packs.filter((p) => typeof p === "string" && p.length <= 64)
      : [];
    if (packs.length === 0) throw fail("packs is empty");
    if (typeof e.keyHash !== "string" || !HEX64.test(e.keyHash)) throw fail("keyHash is not a SHA-256 hex");
    const depositToken = e.depositToken ?? undefined;
    if (depositToken !== undefined && (typeof depositToken !== "string" || !MINT.test(depositToken)))
      throw fail("depositToken must be a token's mint address");
    if (typeof depositToken === "string" && USDC_MINTS.includes(depositToken))
      throw fail("depositToken is USDC, which the checkout pays in already: leave it out");
    return {
      id,
      name,
      returnUrls,
      theme: { accent: String(theme.accent), background: String(theme.background), text: String(theme.text) },
      packs,
      alwaysSell: e.alwaysSell === true,
      ...(depositToken ? { depositToken } : {}),
      keyHash: e.keyHash,
    };
  });
}

export function readAppsFile(file: string): CheckoutApp[] {
  return parseApps(JSON.parse(readFileSync(file, "utf8")) as unknown);
}

/**
 * Adds an app to the registry, or gives a listed one a new key: the key is returned once and only its hash is kept. The
 * entry is checked as the server will read it, so a registry this writes always loads.
 */
export function registerApp(
  registry: unknown[],
  entry: Omit<CheckoutApp, "keyHash">,
): { registry: CheckoutApp[]; key: string } {
  const key = randomBytes(32).toString("base64url");
  const keyHash = createHash("sha256").update(key).digest("hex");
  const others = parseApps(registry).filter((app) => app.id !== entry.id);
  return { registry: parseApps([...others, { ...entry, keyHash }]), key };
}
