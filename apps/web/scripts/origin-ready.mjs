// @ts-check
import { timingSafeEqual } from "node:crypto";
/** @param {Pick<import("node:http").IncomingMessage, "method"|"url"|"headers">} req */
export function isHealthRequest(req) {
  if (req.method === "GET") return req.url === "/" || req.url === "/api/packs";
  return req.method === "POST" && req.url === "/api/cc/generatePack" && req.headers["content-length"] === "1";
}

/**
 * @param {string} commit
 * @param {boolean} enabled
 * @param {import("node:http").RequestListener} handle
 * @returns {import("node:http").RequestListener}
 */
export function originHandler(commit, enabled, handle) {
  return (req, res) => {
    res.setHeader("x-kasor-origin", commit);
    if (req.method === "HEAD" && req.url === "/_kasor-ready") {
      res.writeHead(204, { "cache-control": "no-store" });
      res.end();
      return;
    }
    if (!enabled && !isHealthRequest(req)) {
      res.writeHead(503, { "x-kasor-held": "1", "retry-after": "3", "cache-control": "no-store" });
      res.end();
      return;
    }
    return handle(req, res);
  };
}

/** @param {string} secret @param {import("node:http").RequestListener} handle
 * @returns {import("node:http").RequestListener} */
export function authenticated(secret, handle) {
  if (!/^[a-f0-9]{64}(,[a-f0-9]{64})?$/.test(secret)) throw Error("Missing origin authentication");
  const expected = secret.split(",").map((key) => Buffer.from(key));
  return (req, res) => {
    const value = req.headers["x-kasor-origin-auth"];
    delete req.headers["x-kasor-origin-auth"];
    for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
      if (req.rawHeaders[i].toLowerCase() === "x-kasor-origin-auth") req.rawHeaders.splice(i, 2);
    }
    if (
      typeof value !== "string" ||
      Buffer.byteLength(value) !== 64 ||
      !expected.some((key) => timingSafeEqual(Buffer.from(value), key))
    ) {
      res.writeHead(403, { "cache-control": "no-store" });
      res.end();
      return;
    }
    return handle(req, res);
  };
}

/**
 * Next starts the background work without waiting for it, so what it registers on globalThis arrives after
 * prepare() returns. Resolves with it, or with nothing when it has not arrived in time.
 * @param {symbol} key @param {number} [timeoutMs]
 * @returns {Promise<((requests: Promise<unknown>) => Promise<void>) | undefined>}
 */
export async function registered(key, timeoutMs = 60_000) {
  for (let waited = 0; waited <= timeoutMs; waited += 50) {
    const hook = Reflect.get(globalThis, key);
    if (hook) return hook;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
