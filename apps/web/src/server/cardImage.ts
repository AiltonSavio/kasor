import { isAllowedCardImage } from "@/lib/rip3d/cardImage";

/** The image types a Card may have, matched on the type alone (any parameters are passed on as received). */
const TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export type CardImageResult =
  | { ok: true; type: string; bytes: Uint8Array }
  | { ok: false; status: 404 | 413 | 415 | 502; reason: string };

export type CardImageOptions = {
  fetch?: typeof fetch;
  maxBytes?: number;
  maxHops?: number;
  timeoutMs?: number;
};

/**
 * Fetches a Card's image for the app's own origin. Only https images from the exact hosts in `isAllowedCardImage`;
 * redirects are followed here, one at a time, each checked against the same list; nothing from the caller's request is
 * sent; the size cap is enforced while the body streams, not from Content-Length alone.
 */
export async function fetchCardImage(
  start: string,
  options: CardImageOptions = {},
): Promise<CardImageResult> {
  const doFetch = options.fetch ?? fetch;
  const maxBytes = options.maxBytes ?? 4_000_000;
  const maxHops = options.maxHops ?? 3;
  const signal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  let url = start;
  for (let hop = 0; hop <= maxHops; hop++) {
    if (!isAllowedCardImage(url)) return { ok: false, status: 404, reason: "host not allowed" };
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        headers: {},
        signal,
      });
    } catch {
      return { ok: false, status: 502, reason: "image unavailable" };
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return { ok: false, status: 404, reason: "redirect without a location" };
      try {
        url = new URL(next, url).href;
      } catch {
        return { ok: false, status: 404, reason: "bad redirect" };
      }
      continue;
    }
    if (!res.ok) return { ok: false, status: 404, reason: "not found" };
    const type = res.headers.get("content-type") ?? "";
    if (!TYPES.has(type.split(";")[0]?.trim().toLowerCase() ?? "")) {
      return { ok: false, status: 415, reason: "not a png, jpeg or webp image" };
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes)
      return { ok: false, status: 413, reason: "too large" };
    const reader = res.body?.getReader();
    if (!reader) return { ok: false, status: 502, reason: "no body" };
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      let step: ReadableStreamReadResult<Uint8Array>;
      try {
        step = await reader.read();
      } catch {
        return { ok: false, status: 502, reason: "image unavailable" };
      }
      if (step.done) break;
      total += step.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, reason: "too large" };
      }
      chunks.push(step.value);
    }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
    return { ok: true, type, bytes };
  }
  return { ok: false, status: 404, reason: "too many redirects" };
}
