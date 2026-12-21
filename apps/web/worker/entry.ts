import type { Hidden } from "../src/lib/hidden";
import { legacyMintPath } from "../src/lib/routes";
import { countryVerdict, HIDE_HEADER } from "../src/server/country";
import { VISITOR_HEADER } from "../src/server/visitor";
import { type Channels, platformCall } from "./hooks";
import { picturePath } from "./pictureCache";
import { sharedPath } from "./publicCache";

/** What the Worker's front door is handed for one request. `worker/index.ts` fills it from Cloudflare. */
export type Front = {
  shared?: (request: Request, read: () => Promise<Response>) => Promise<Response>;
  /** A link preview's picture from the edge's kept copy, drawn by `read` when there is none. */
  pictures?: (request: Request, read: () => Promise<Response>) => Promise<Response>;
  network: "devnet" | "mainnet";
  country: string | undefined;
  /** Cloudflare's region code within `country` (ISO 3166-2 without the country). */
  region?: string;
  visitor: string | undefined;
  /** The Next app, in this Worker. */
  app(request: Request, publication?: { url: string; response: Response }): Promise<Response>;
  /** The Node server that owns the Purchases and Pack Split records, when one is set. */
  origin?: (request: Request) => Promise<Response>;
  /** Writes what is hidden on the page's `<html>`. */
  mark(response: Response, hide: Hidden[]): Response;
  /** Checks the Telegram and Discord calls on `/api/hooks/` (`worker/hooks.ts`). */
  channels?: Channels;
  /** Waits between tries of a page's read while the origin restarts; a timer unless a test passes its own. */
  wait?: (ms: number) => Promise<void>;
};

/** A deploy holds the origin for seconds: a page visit waits that long instead of showing an error. */
const PAGE_TRIES = 40;
const PAGE_TRY_MS = 1000;
const unmarkedGateway = (answer: Response) =>
  [502, 503, 504, 530].includes(answer.status) && !answer.headers.has("x-kasor-origin");
const held = (answer: Response) => answer.status === 503 && answer.headers.get("x-kasor-held") === "1";

const BOARD_READ = "/api/games/board";
const ORIGIN_OWNED = [BOARD_READ, "/api/cc", "/api/purchases", "/api/split", "/api/rooms", "/api/checkout"];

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
  if (
    front.network !== "devnet" &&
    (url.pathname === BOARD_READ || url.pathname.startsWith(`${BOARD_READ}/`))
  )
    return new Response(null, { status: 404 });
  if (url.hostname === "www.kasor.app") {
    url.hostname = "kasor.app";
    url.protocol = "https:";
    return Response.redirect(url, 308);
  }
  if (url.protocol === "http:" && TOKEN_HOSTS.has(url.hostname)) {
    url.protocol = "https:";
    return Response.redirect(url, 308);
  }
  // A platform's call, checked before the country rules: Telegram's and Discord's servers are not visitors.
  if (url.pathname === "/api/hooks" || url.pathname.startsWith("/api/hooks/"))
    return platformCall(request, url, front.network, front.channels, front.origin);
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
  headers.delete("x-kasor-origin-auth");
  headers.delete(VISITOR_HEADER);
  headers.delete(HIDE_HEADER);
  if (front.visitor) headers.set(VISITOR_HEADER, front.visitor);
  if (verdict.hide.length > 0) headers.set(HIDE_HEADER, verdict.hide.join(" "));
  const forwarded = new Request(request, { headers });

  const read = async () => {
    // The Pack offer and the purchase must see the same stock refresh and incremental swap quotes.
    const betaOffer = TOKEN_HOSTS.has(url.hostname) && /^\/api\/tokens\/[^/]+\/packs$/.test(url.pathname);
    // Resolve shared links before Next starts streaming HTML. Reuse that
    // exact read in the render so a hold can never become a missing link.
    const link = /^\/token-pack\/([a-f0-9]{32})(\/opengraph-image)?\/?$/.exec(url.pathname);
    const mint =
      /^\/tokens\/([^/]+?)(?:\/share-image)?\/?$/.exec(url.pathname)?.[1] ??
      (/^\/packs\/[^/]+\/split$/.test(url.pathname) ? url.searchParams.get("token") : null);
    const query = link
      ? `${link[2] ? "id" : "resolve"}=${link[1]}`
      : mint && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)
        ? `mint=${mint}`
        : undefined;
    const publication =
      query && ["GET", "HEAD"].includes(request.method)
        ? new Request(`http://origin/api/checkout/pages?${query}`, { cache: "no-store" })
        : undefined;
    if (front.origin && (publication || ownedByOrigin(url.pathname) || betaOffer)) {
      let answer: Response | undefined;
      const wait = front.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
      // Only a page's own read is tried again: it changes nothing, so asking twice is safe.
      // A preview picture is asked by a chat app that will not wait: one try, and its refusal is never kept.
      const picture = /\/(?:share|opengraph)-image\/?$/.test(url.pathname);
      for (let tries = publication && !picture ? PAGE_TRIES : 1; tries > 0; tries--) {
        try {
          answer = await front.origin(publication ? publication.clone() : forwarded);
        } catch {
          // A missing tunnel response does not establish whether a write ran.
          answer = undefined;
        }
        if (tries === 1 || (answer && !unmarkedGateway(answer) && !held(answer))) break;
        await wait(PAGE_TRY_MS);
      }
      if (!answer || unmarkedGateway(answer)) {
        return Response.json(
          { error: "Back in a moment. Please try again shortly.", code: "ORIGIN_UNREACHABLE" },
          { status: 503, headers: { "cache-control": "no-store", "retry-after": "3" } },
        );
      }
      if (held(answer)) {
        return Response.json(
          { code: "ORIGIN_HELD", error: "Back in a moment. Please wait while we reconnect." },
          { status: 503, headers: { "retry-after": "3", "cache-control": "no-store" } },
        );
      }
      if (publication && (answer.ok || answer.status === 404))
        return front.app(forwarded, { url: publication.url, response: answer });
      return answer;
    }
    return front.app(forwarded);
  };
  const shared = request.method === "GET" && sharedPath(url.pathname);
  const picture = request.method === "GET" && picturePath(url.pathname);
  const response =
    shared && front.shared
      ? await front.shared(forwarded, read)
      : picture && front.pictures
        ? await front.pictures(forwarded, read)
        : await read();
  const cachedImage = url.pathname === "/api/card-image" || url.pathname === "/api/tokens/image";
  if (url.pathname.startsWith("/api/") && (!response.ok || (!shared && !cachedImage))) {
    const privateResponse = new Response(response.body, response);
    privateResponse.headers.set("cache-control", "no-store");
    return privateResponse;
  }
  const isPage = response.headers.get("content-type")?.startsWith("text/html") ?? false;
  return verdict.hide.length > 0 && isPage ? front.mark(response, verdict.hide) : response;
}
