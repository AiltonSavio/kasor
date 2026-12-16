import { createHash, timingSafeEqual } from "node:crypto";
import { USDC_DECIMALS } from "@/lib/money";
import type { OwnerRipRecord, RipRecord } from "./routes";
import type { Payout } from "./store";

const hash = (text: string) => createHash("sha256").update(text).digest();
const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

type Owed = { rips: number; share: string };

/** Undefined for the operator's own key; else the refusal: 404 on a server given no key, 401 for any other caller. */
export function operatorKeyRefusal(request: Request, key: string | undefined): Response | undefined {
  if (!key) return json(404, { error: "Not found." });
  const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!given || !timingSafeEqual(hash(given), hash(key))) return json(401, { error: "Wrong key." });
}

/**
 * The fee record for Kasor's operator: every paid checkout rip between two dates, and what each app and each token
 * page's owner is owed (a share of the Pack Fee, paid by hand), an owner's by page and by the date the pack was
 * reserved, as the owner's own report dates it; then every payout recorded and each wallet's total paid. Only the running server can read it, as it alone holds the purchase records. Off without
 * `CHECKOUT_RECORD_KEY`; the Worker also refuses every `/api/internal/` route to a visitor.
 */
export async function recordReply(
  request: Request,
  deps: {
    key: string | undefined;
    record: (app?: string) => Promise<RipRecord[]>;
    ownerRecord?: (owner?: string) => Promise<OwnerRipRecord[]>;
    /** Every payout recorded, whatever the dates asked: what is still owed is all that was owed less all that was paid. */
    payouts?: (payee?: string) => Payout[];
  },
): Promise<Response> {
  const refused = operatorKeyRefusal(request, deps.key);
  if (refused) return refused;
  const query = new URL(request.url).searchParams;
  const from = query.get("from") ? Date.parse(query.get("from") as string) : 0;
  const to = query.get("to") ? Date.parse(query.get("to") as string) : Number.POSITIVE_INFINITY;
  if (Number.isNaN(from) || Number.isNaN(to))
    return json(400, { error: "from and to take dates such as 2026-12-01." });
  const within = (r: { openedAt: number }) => r.openedAt >= from && r.openedAt < to;
  const app = query.get("app") ?? undefined;
  const owner = query.get("owner") ?? undefined;
  const rips = owner && !app ? [] : (await deps.record(app)).filter(within);
  const ownerRips =
    app && !owner
      ? []
      : ((await deps.ownerRecord?.(owner)) ?? []).filter((r) => r.reservedAt >= from && r.reservedAt < to);
  const add = (held: Owed | undefined, share: string): Owed => ({
    rips: (held?.rips ?? 0) + 1,
    share: (BigInt(held?.share ?? 0) + BigInt(share)).toString(),
  });
  const owed: Record<string, Owed> = {};
  for (const r of rips) owed[r.app] = add(owed[r.app], r.share);
  const owedOwners: Record<string, Owed & { pages: Record<string, Owed> }> = {};
  for (const r of ownerRips) {
    const pages = owedOwners[r.owner]?.pages ?? {};
    pages[r.page] = add(pages[r.page], r.share);
    owedOwners[r.owner] = { ...add(owedOwners[r.owner], r.share), pages };
  }
  const payouts = (deps.payouts?.(owner) ?? []).map((p) => ({
    signature: p.signature,
    payee: p.payee,
    amount: p.amount.toString(),
    recordedAt: p.recordedAt,
  }));
  const paid: Record<string, string> = {};
  for (const p of payouts) paid[p.payee] = (BigInt(paid[p.payee] ?? 0) + BigInt(p.amount)).toString();
  return json(200, { rips, owed, ownerRips, owedOwners, payouts, paid, decimals: USDC_DECIMALS });
}
