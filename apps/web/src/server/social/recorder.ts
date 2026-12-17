import type { CheckoutStore } from "../checkout/store";
import type { PurchaseStore } from "../purchases/store";
import { readAwardFacts } from "./facts";
import type { SocialStore } from "./store";

type Sources = {
  social: SocialStore;
  purchases: Pick<PurchaseStore, "lastEvent" | "deliveryEvents" | "deliveredIds" | "get">;
  binding: CheckoutStore["purchaseBinding"];
  owner: (page: string | undefined, mint: string, buyer: string) => string | null | undefined;
  signal?: AbortSignal;
  card: (address: string) => Promise<unknown>;
  alert: (event: string, detail: Record<string, unknown>) => void;
  now: () => number;
};

export function recorder({ social, purchases, binding, owner, card, alert, now, signal }: Sources) {
  const limit = 500;
  let liveTurn = false;
  return async () => {
    const at = social.clock(now());
    const state = social.state();
    social.batch(() => {
      const last = purchases.lastEvent();
      const startCursor = state.start_cursor ?? last;
      social.startup(last, last < state.cursor || startCursor > last);
      if (last < state.cursor) {
        state.watermark = 0;
        state.sweep_end = null;
        state.reconciled = null;
        state.backfill_complete = 0;
        liveTurn = false;
      }
      const sweeping =
        state.sweep_end !== null ||
        state.reconciled === null ||
        (state.cursor >= startCursor && at - state.reconciled >= 3600000);
      // Snapshot both high-water marks on the first page. Later marks stay in the event stream.
      // Finish initial backfill first, then interleave hourly pages with live events.
      if (sweeping && !liveTurn) {
        const page = purchases.deliveredIds(state.watermark, limit, state.sweep_end ?? undefined);
        if (state.sweep_end === null) state.cursor = page.cursor;
        if (page.after >= page.until) {
          state.backfill_complete = 1;
          state.reconciled = at;
          state.watermark = 0;
          state.sweep_end = null;
        } else {
          state.watermark = page.after;
          state.sweep_end = page.until;
        }
        social.enqueue(page.ids, state, at);
        liveTurn = state.sweep_end !== null && state.reconciled !== null;
      } else {
        liveTurn = false;
        const events = purchases.deliveryEvents(state.cursor, limit);
        if (events.after !== state.cursor) social.enqueue(events.ids, { ...state, cursor: events.after }, at);
      }
      for (const { purchase, seen, alerted } of social.due(at)) {
        let mint: string | null | undefined;
        let delivered: number | null | undefined;
        const defer = (reason: string, error?: unknown) => {
          const expired = at - seen >= 86400000;
          if (error) alert("scan-failed", { purchase, error: String(error) });
          if (expired && !alerted) alert(reason, { purchase });
          social.defer(purchase, at, expired, mint, reason, delivered);
        };
        try {
          const session = binding(purchase);
          if (!session) {
            defer("unresolved-binding");
            continue;
          }
          if (session.kind !== "public" || !session.depositToken) {
            social.skip(purchase);
            continue;
          }
          mint = session.depositToken;
          const p = purchases.get(purchase);
          if (!p || p.id !== purchase) throw Error("Missing delivery");
          delivered = p.deliveredAt;
          const recorded = owner(session.page?.id, mint, session.wallet);
          if (recorded === undefined || (session.page && !recorded)) {
            defer("unresolved-page");
            continue;
          }
          social.record(p, session, recorded, seen, at);
        } catch (error) {
          defer("scan-failed", error);
        }
      }
      social.finishScan();
    });
    const stopped = new Set<string>();
    const caughtUp = !!social.state().caught_up;
    if (caughtUp) social.judge(at, alert, stopped);
    // No network wait inside a transaction or before publishing the delivery.
    const results = await Promise.allSettled(
      social.unread(at).map(async (row) => {
        const record = await card(row.address).catch(() => null);
        if (signal?.aborted) return;
        const readAt = social.clock(now());
        try {
          social.facts(row.purchase, readAwardFacts(record, row.insured), readAt, record, at);
        } catch (error) {
          alert("scan-failed", { purchase: row.purchase, error: String(error) });
          social.retryFacts(row.purchase, readAt, at);
          throw error;
        }
        if (caughtUp) social.judge(readAt, alert, stopped);
      }),
    );
    const failures = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
    if (failures.length)
      throw new AggregateError(
        failures,
        `Failed to record ${failures.length} Card reads: ${String(failures[0])}`,
      );
  };
}
