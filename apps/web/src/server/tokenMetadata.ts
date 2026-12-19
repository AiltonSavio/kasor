// On-chain token metadata read through the RPC provider's DAS `getAsset` (Token-2022 metadata extension or Metaplex
// metadata). Used only as a fallback when CoinGecko has no listing for a mint yet. A creator chooses these values, so
// callers keep the mint address visible next to the name and load the image through `/api/tokens/image?mint=...`.

import { isAddress } from "@solana/kit";
import { shortAddress } from "@/lib/accountMenu";
import type { TokenNames } from "@/lib/tokenPack/token";
import { type CardImageOptions, type CardImageResult, fetchAllowedImage } from "./cardImage";
import { type LimitResult, limitMessage } from "./limiter";
import { visitorAddress } from "./visitor";

export type TokenMetadata = { name?: string; symbol?: string; imageUrl?: string };

export type TokenMetadataReader = {
  read: (mint: string) => Promise<TokenMetadata | undefined>;
};

export type DasCall = <T>(
  method: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<T>;

const MAX_NAME = 64;
const MAX_SYMBOL = 16;
const MAX_IMAGE_BYTES = 512_000;
const IMAGE_TIMEOUT_MS = 5_000;
export const GET_ASSET_TIMEOUT_MS = 3_000;
const FOUND_TTL_MS = 300_000;
const MISSING_TTL_MS = 60_000;
const CACHE_PRUNE_AT = 2_000;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);

function clean(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replaceAll("\0", "").replace(/\s+/g, " ").trim();
  if (!trimmed) return undefined;
  return Array.from(trimmed).slice(0, max).join("");
}

/** Whether a creator-chosen token image URL is a safe public HTTPS host (never HTTP, credentials, local or IP literal). */
export function isSafeTokenImageUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  if (u.port !== "" && u.port !== "443") return false;
  const rawHost = u.hostname.toLowerCase();
  const host = rawHost.endsWith(".") ? rawHost.slice(0, -1) : rawHost;
  if (!host || host.length > 253 || !host.includes(".")) return false;
  if (
    host === "localhost" ||
    host === "kasor.app" ||
    host.endsWith(".kasor.app") ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa")
  )
    return false;
  if (host.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^0x/i.test(host) || /^\d+$/.test(host))
    return false;
  return true;
}

/** The bounded same-origin route that serves a token's creator-chosen image. */
export const tokenImagePath = (mint: string) => `/api/tokens/image?mint=${encodeURIComponent(mint)}`;

/** Parses a DAS `getAsset` result for a fungible token (Token-2022 metadata extension or Metaplex metadata). */
export function parseAssetTokenMetadata(asset: unknown): TokenMetadata | undefined {
  const a = obj(asset);
  if (!a) return undefined;
  const content = obj(a.content);
  const metadata = obj(content?.metadata);
  const tokenInfo = obj(a.token_info);
  const name = clean(metadata?.name, MAX_NAME);
  const symbol = clean(metadata?.symbol, MAX_SYMBOL) ?? clean(tokenInfo?.symbol, MAX_SYMBOL);
  if (!name && !symbol) return undefined;

  let imageUrl: string | undefined;
  const linked = obj(content?.links)?.image;
  if (typeof linked === "string" && isSafeTokenImageUrl(linked)) imageUrl = linked;
  if (!imageUrl && Array.isArray(content?.files)) {
    for (const entry of content.files) {
      const file = obj(entry);
      const uri = file?.uri;
      const mime = typeof file?.mime === "string" ? file.mime.split(";")[0]?.trim().toLowerCase() : "";
      if (typeof uri === "string" && isSafeTokenImageUrl(uri) && (!mime || ALLOWED_MIME.has(mime))) {
        imageUrl = uri;
        break;
      }
    }
  }
  return {
    ...(name ? { name } : {}),
    ...(symbol ? { symbol } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
}

/** A token's display names from on-chain metadata; its image always goes through Kasor's bounded route. */
export function metadataNames(mint: string, meta: TokenMetadata): TokenNames {
  const symbol = meta.symbol || shortAddress(mint);
  return {
    mint,
    name: meta.name || symbol,
    symbol,
    ...(meta.imageUrl ? { image: tokenImagePath(mint) } : {}),
  };
}

export function createTokenMetadataReader(deps: {
  rpc?: DasCall;
  now?: () => number;
  foundTtlMs?: number;
  missingTtlMs?: number;
  timeoutMs?: number;
}): TokenMetadataReader {
  const now = deps.now ?? Date.now;
  const foundTtl = deps.foundTtlMs ?? FOUND_TTL_MS;
  const missingTtl = deps.missingTtlMs ?? MISSING_TTL_MS;
  const timeoutMs = deps.timeoutMs ?? GET_ASSET_TIMEOUT_MS;
  const cache = new Map<string, { at: number; ttl: number; value: TokenMetadata | undefined }>();
  const inflight = new Map<string, Promise<TokenMetadata | undefined>>();

  return {
    async read(mint: string): Promise<TokenMetadata | undefined> {
      if (!deps.rpc || !isAddress(mint)) return undefined;
      const hit = cache.get(mint);
      if (hit && now() - hit.at < hit.ttl) return hit.value;
      const active = inflight.get(mint);
      if (active) return active;

      const work = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const asset = await deps.rpc?.<unknown>("getAsset", { id: mint }, controller.signal);
          const value = parseAssetTokenMetadata(asset);
          const at = now();
          if (cache.size >= CACHE_PRUNE_AT) {
            for (const [k, entry] of cache) if (at - entry.at >= entry.ttl) cache.delete(k);
          }
          cache.set(mint, { at, ttl: value ? foundTtl : missingTtl, value });
          return value;
        } catch {
          cache.set(mint, { at: now(), ttl: missingTtl, value: undefined });
          return undefined;
        } finally {
          clearTimeout(timer);
          inflight.delete(mint);
        }
      })();
      inflight.set(mint, work);
      return work;
    },
  };
}

export function fetchTokenImage(url: string, options: CardImageOptions = {}): Promise<CardImageResult> {
  return fetchAllowedImage(url, isSafeTokenImageUrl, {
    maxBytes: MAX_IMAGE_BYTES,
    maxHops: 3,
    timeoutMs: IMAGE_TIMEOUT_MS,
    ...options,
  });
}

export function createTokenImageRoute(deps: {
  metadata: TokenMetadataReader;
  limiter: { hit: (key: string) => LimitResult };
  fetch?: typeof fetch;
  maxBytes?: number;
  timeoutMs?: number;
}) {
  return async function handle(request: Request): Promise<Response> {
    const limit = deps.limiter.hit(visitorAddress(request));
    if (!limit.ok) {
      return Response.json(
        { error: limitMessage(limit.retryAfterSecs) },
        { status: 429, headers: { "retry-after": String(limit.retryAfterSecs) } },
      );
    }
    const mint = new URL(request.url).searchParams.get("mint") ?? "";
    if (!isAddress(mint)) {
      return Response.json(
        { error: "invalid mint" },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }
    const meta = await deps.metadata.read(mint);
    if (!meta?.imageUrl) {
      return Response.json({ error: "not found" }, { status: 404, headers: { "cache-control": "no-store" } });
    }
    const result = await fetchTokenImage(meta.imageUrl, {
      fetch: deps.fetch,
      maxBytes: deps.maxBytes,
      timeoutMs: deps.timeoutMs,
    });
    if (!result.ok) {
      return Response.json(
        { error: result.reason },
        { status: result.status, headers: { "cache-control": "no-store" } },
      );
    }
    const mime = result.type.split(";")[0]?.trim().toLowerCase() ?? "application/octet-stream";
    return new Response(result.bytes as BodyInit, {
      headers: {
        "content-type": mime,
        "cache-control": "public, max-age=86400",
        "x-content-type-options": "nosniff",
      },
    });
  };
}
