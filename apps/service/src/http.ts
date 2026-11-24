import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  type AttestDeps,
  type AttestOutcome,
  type AttestRequest,
  attestDraw,
  type PreflightRequest,
  preflightDraw,
} from "./attestor";
import type { Logger } from "./log";

const MAX_BODY_BYTES = 64 * 1024;

const json = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));

function send(response: ServerResponse, status: number, body: unknown) {
  const text = json(body);
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
  });
  response.end(text);
}

class TooLarge extends Error {}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new TooLarge();
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface ServerOptions {
  /** Requests to `/attest` allowed per remote address in a minute. Default 30. */
  rateLimitPerMinute?: number;
  /** Milliseconds; for tests. */
  now?: () => number;
}

const statusOf = (outcome: AttestOutcome) => (outcome.ok ? 200 : outcome.kind === "refused" ? 422 : 503);

/**
 * `POST /attest` with `{card, player, principal, quote}` answers 200 with the partly signed Draw transaction, 422 with a
 * named refusal, or 503 when the Attestor could not check. `GET /health` names the Attestor's public key. The web
 * app's own server can call `attestDraw` directly instead.
 */
export function createAttestorServer(deps: AttestDeps, logger: Logger, options: ServerOptions = {}): Server {
  const limit = options.rateLimitPerMinute ?? 30;
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  /** True when this address has used up its requests for the current minute. */
  const limited = (who: string) => {
    const at = now();
    if (windows.size > 1_000) {
      for (const [key, w] of windows) if (at - w.start >= 60_000) windows.delete(key);
    }
    const w = windows.get(who);
    if (!w || at - w.start >= 60_000) {
      windows.set(who, { start: at, count: 1 });
      return false;
    }
    w.count += 1;
    return w.count > limit;
  };
  return createServer(async (request, response) => {
    try {
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      if (path === "/health") {
        if (request.method !== "GET") return send(response, 405, { ok: false, error: "method not allowed" });
        return send(response, 200, { ok: true, attestor: deps.attestor.address });
      }
      if (path !== "/attest" && path !== "/preflight")
        return send(response, 404, { ok: false, error: "not found" });
      if (request.method !== "POST") return send(response, 405, { ok: false, error: "method not allowed" });

      const who = request.socket.remoteAddress ?? "unknown";
      if (limited(who)) {
        logger.warn("draw-rate-limited", { address: who });
        response.setHeader("retry-after", "60");
        return send(response, 429, {
          ok: false,
          kind: "rate-limited",
          reason: "rate-limited",
          message: "Too many requests from this address; try again in a minute.",
        });
      }
      const asked = path === "/preflight";
      let body: AttestRequest & PreflightRequest;
      try {
        body = JSON.parse(await readBody(request));
      } catch (error) {
        if (error instanceof TooLarge) return send(response, 413, { ok: false, error: "request too large" });
        return send(response, 400, { ok: false, error: "the body is not JSON" });
      }
      if (asked) {
        const checked = await preflightDraw(body, deps);
        const status = checked.ok ? 200 : checked.kind === "refused" ? 422 : 503;
        if (!checked.ok && checked.kind === "unavailable") {
          const { detail: _detail, ...visible } = checked;
          return send(response, status, visible);
        }
        return send(response, status, checked);
      }
      const outcome = await attestDraw(body, deps);
      if (outcome.ok) {
        logger.info("draw-attested", {
          card: outcome.draw.card,
          player: outcome.draw.player,
          principal: outcome.draw.principal,
          windowEnd: outcome.draw.windowEnd,
          deadline: outcome.draw.deadline,
          totals: outcome.totals,
        });
      } else {
        logger.warn(outcome.kind === "refused" ? "draw-refused" : "draw-unavailable", {
          reason: outcome.reason,
          message: outcome.message,
          totals: outcome.totals,
          ...(outcome.kind === "unavailable" ? { detail: outcome.detail } : {}),
        });
      }
      if (!outcome.ok && outcome.kind === "unavailable") {
        const { detail: _detail, ...visible } = outcome;
        return send(response, 503, visible);
      }
      send(response, statusOf(outcome), outcome);
    } catch (error) {
      logger.error("attest-failed", { error: error instanceof Error ? error.message : String(error) });
      send(response, 500, { ok: false, kind: "error", message: "the Attestor failed; see its log" });
    }
  });
}
