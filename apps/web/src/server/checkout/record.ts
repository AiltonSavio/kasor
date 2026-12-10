import { createHash, timingSafeEqual } from "node:crypto";
import { USDC_DECIMALS } from "@/lib/money";
import type { RipRecord } from "./routes";

const hash = (text: string) => createHash("sha256").update(text).digest();
const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * The fee record for Kasor's operator: every paid checkout rip between two dates, and what each app is owed (its half of
 * the Pack Fee, paid by hand). Only the running server can read it, as it alone holds the purchase records. Off without
 * `CHECKOUT_RECORD_KEY`; the Worker also refuses every `/api/internal/` route to a visitor.
 */
export async function recordReply(
  request: Request,
  deps: { key: string | undefined; record: (app?: string) => Promise<RipRecord[]> },
): Promise<Response> {
  if (!deps.key) return json(404, { error: "Not found." });
  const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!given || !timingSafeEqual(hash(given), hash(deps.key))) return json(401, { error: "Wrong key." });
  const query = new URL(request.url).searchParams;
  const from = query.get("from") ? Date.parse(query.get("from") as string) : 0;
  const to = query.get("to") ? Date.parse(query.get("to") as string) : Number.POSITIVE_INFINITY;
  if (Number.isNaN(from) || Number.isNaN(to))
    return json(400, { error: "from and to take dates such as 2026-12-01." });
  const rips = (await deps.record(query.get("app") ?? undefined)).filter(
    (r) => r.openedAt >= from && r.openedAt < to,
  );
  const owed: Record<string, { rips: number; share: string }> = {};
  for (const r of rips) {
    const held = owed[r.app] ?? { rips: 0, share: "0" };
    owed[r.app] = { rips: held.rips + 1, share: (BigInt(held.share) + BigInt(r.share)).toString() };
  }
  return json(200, { rips, owed, decimals: USDC_DECIMALS });
}
