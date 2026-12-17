import type { Hidden } from "../src/lib/hidden";
import { legacyMintPath } from "../src/lib/routes";
import { countryVerdict, HIDE_HEADER } from "../src/server/country";
import { VISITOR_HEADER } from "../src/server/visitor";
import { sharedPath } from "./publicCache";

/** What the Worker's front door is handed for one request. `worker/index.ts` fills it from Cloudflare. */
export type Front = {
  shared?: (request: Request, read: () => Promise<Response>) => Promise<Response>;
  network: "devnet" | "mainnet";
  country: string | undefined;
  /** Cloudflare's region code within `country` (ISO 3166-2 without the country). */
  region?: string;
  visitor: string | undefined;
  /** The Next app, in this Worker. */
  app(request: Request): Promise<Response>;
  /** The Node server that owns the Purchases and Pack Split records, when one is set. */
  origin?: (request: Request) => Promise<Response>;
  /** Writes what is hidden on the page's `<html>`. */
  mark(response: Response, hide: Hidden[]): Response;
};

const ORIGIN_OWNED = ["/api/cc", "/api/purchases", "/api/split", "/api/checkout"];

export const ownedByOrigin = (pathname: string) =>
  ORIGIN_OWNED.some((root) => pathname === root || pathname.startsWith(`${root}/`));

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function refusal(pathname: string, sentence: string): Response {
  const headers = { "cache-control": "no-store" };
  if (pathname.startsWith("/api/")) {
    return Response.json({ error: sentence, code: "COUNTRY_BLOCKED" }, { status: 451, headers });
  }
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Kasor</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#f3efe6;font:18px/1.5 system-ui,sans-serif}p{max-width:32rem;margin:2rem}</style></head><body><p>${escapeHtml(sentence)}</p></body></html>`;
  return new Response(page, {
    status: 451,
    headers: { ...headers, "content-type": "text/html; charset=utf-8" },
  });
}

// The addresses that serve the token pages.
const TOKEN_HOSTS = new Set(["kasor.app", "beta.kasor.app"]);

export async function serve(request: Request, front: Front): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname === "www.kasor.app") {
    url.hostname = "kasor.app";
    url.protocol = "https:";
    return Response.redirect(url, 308);
  }
  if (url.protocol === "http:" && TOKEN_HOSTS.has(url.hostname)) {
    url.protocol = "https:";
    return Response.redirect(url, 308);
  }
  // Routes one of our servers calls on the other; a visitor has no business there.
  if (url.pathname.startsWith("/api/internal/")) return new Response(null, { status: 404 });
  const verdict = countryVerdict({
    network: front.network,
    country: front.country,
    region: front.region,
    pathname: url.pathname,
  });
  if (verdict.kind === "refuse") return refusal(url.pathname, verdict.sentence);

  if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
    const target = legacyMintPath(url.searchParams);
    if (target) return Response.redirect(new URL(target, url), 308);
  }

  const headers = new Headers(request.headers);
  headers.delete(VISITOR_HEADER);
  headers.delete(HIDE_HEADER);
  if (front.visitor) headers.set(VISITOR_HEADER, front.visitor);
  if (verdict.hide.length > 0) headers.set(HIDE_HEADER, verdict.hide.join(" "));
  const forwarded = new Request(request, { headers });

  const read = async () => {
    // The Pack offer and the purchase must see the same stock refresh and incremental swap quotes.
    const betaOffer = TOKEN_HOSTS.has(url.hostname) && /^\/api\/tokens\/[^/]+\/packs$/.test(url.pathname);
    if (front.origin && (ownedByOrigin(url.pathname) || betaOffer)) {
      try {
        return await front.origin(forwarded);
      } catch {
        return Response.json(
          { error: "Packs are away for a moment. Try again shortly.", code: "ORIGIN_UNREACHABLE" },
          { status: 503, headers: { "cache-control": "no-store", "retry-after": "5" } },
        );
      }
    }
    return front.app(forwarded);
  };
  const shared = request.method === "GET" && sharedPath(url.pathname);
  const response = shared && front.shared ? await front.shared(forwarded, read) : await read();
  if (url.pathname.startsWith("/api/") && (!response.ok || (!shared && url.pathname !== "/api/card-image"))) {
    const privateResponse = new Response(response.body, response);
    privateResponse.headers.set("cache-control", "no-store");
    return privateResponse;
  }
  const isPage = response.headers.get("content-type")?.startsWith("text/html") ?? false;
  return verdict.hide.length > 0 && isPage ? front.mark(response, verdict.hide) : response;
}
