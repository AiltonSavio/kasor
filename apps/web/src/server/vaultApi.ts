import { CC_API, NETWORK, type Network } from "@/lib/config";
import { keySource, textOf } from "./serverKey";

/**
 * The vault credits our Pack Fee only when the request that creates the Pack carries our partner key in this header.
 * The key is a server secret: this module is never in a client chunk (`check-client-secrets.mjs` fails on the header).
 */
const PARTNER_HEADER = "x-api-key";
const CREATES_A_PACK = "/api/generatePack";

export class PartnerKeyMissing extends Error {
  readonly code = "PARTNER_KEY_MISSING";
  constructor() {
    super("No partner key is configured (CC_PARTNER_KEY): a Pack made now would carry no Pack Fee.");
  }
}

/** A request to the vault's gacha API, by path (`/api/machines`). The only way server code reaches that API. */
export type VaultApi = (path: string, init?: RequestInit) => Promise<Response>;

/** Mainnet sells a Pack only with the key; devnet works without one and sends it when one is configured. */
export const partnerKeyRequired = (network: Network) => network === "mainnet";

const fileReads = new Map<string, Promise<string>>();

/** The partner key: the secret `CC_PARTNER_KEY` (the Worker), else the file `CC_PARTNER_KEY_FILE` names (a Node server). */
export async function partnerKey(env: Record<string, string | undefined> = process.env) {
  const source = keySource(env, "CC_PARTNER_KEY");
  if (!source) return undefined;
  if (source.kind === "secret") return (await textOf(source)) || undefined;
  let read = fileReads.get(source.path);
  if (!read) {
    read = textOf(source);
    fileReads.set(source.path, read);
    read.catch(() => fileReads.delete(source.path));
  }
  return (await read) || undefined;
}

const warned = new Set<string>();
const warnOnce = (line: string) => {
  if (warned.has(line)) return;
  warned.add(line);
  console.warn(line);
};

export function vaultApi(
  options: {
    network?: Network;
    api?: string;
    fetchFn?: typeof fetch;
    partnerKey?: () => Promise<string | undefined>;
    /** Where the once-only notes go; the server log by default. */
    warn?: (line: string) => void;
  } = {},
): VaultApi {
  const network = options.network ?? NETWORK;
  const api = options.api ?? CC_API;
  const fetchFn = options.fetchFn ?? fetch;
  const keyOf = options.partnerKey ?? (() => partnerKey());
  const said = new Set<string>();
  const once = (event: string, detail: Record<string, unknown> = {}) => {
    const line = JSON.stringify({ level: "warn", msg: event, network, ...detail });
    if (!options.warn) return warnOnce(line);
    if (said.has(line)) return;
    said.add(line);
    options.warn(line);
  };

  return async (path, init = {}) => {
    const key = await keyOf().catch((error) => {
      once("partner-key-unreadable", { error: String(error) });
      return undefined;
    });
    if (!key && path.startsWith(CREATES_A_PACK) && partnerKeyRequired(network)) {
      once("partner-key-missing", { refused: "every Pack until CC_PARTNER_KEY is set" });
      throw new PartnerKeyMissing();
    }
    const headers = new Headers(init.headers);
    if (key) headers.set(PARTNER_HEADER, key);
    return fetchFn(`${api}${path}`, { ...init, headers });
  };
}
