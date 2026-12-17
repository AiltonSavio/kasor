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
    const at = now();
    const state = social.state();
    social.batch(() => {
      if (purchases.lastEvent() < state.cursor) {
        state.watermark = 0;
        state.sweep_end = null;
        state.reconciled = null;
        state.backfill_complete = 0;
        liveTurn = false;
      }
      const sweeping =
        state.sweep_end !== null || state.reconciled === null || at - state.reconciled >= 3600000;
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
        const defer = (reason: string, immediate = false) => {
          const report = immediate || at - seen >= 86400000;
          if (report && !alerted) alert(reason, { purchase });
          let delivered: number | null | undefined;
          try {
            delivered = purchases.get(purchase)?.deliveredAt;
          } catch {
            delivered = undefined;
          }
          social.defer(purchase, at, report || !!alerted, delivered, session?.depositToken);
        };
        let session: ReturnType<typeof binding>;
        try {
          session = binding(purchase);
        } catch {
          session = undefined;
        }
        if (!session) {
          defer("unresolved-binding");
          continue;
        }
        if (session.kind !== "public" || !session.depositToken) {
          social.skip(purchase);
          continue;
        }
        let recorded: ReturnType<typeof owner>;
        try {
          recorded = owner(session.page?.id, session.depositToken, session.wallet);
        } catch {
          recorded = undefined;
        }
        if (recorded === undefined || (session.page && !recorded)) {
          defer("unresolved-page");
          continue;
        }
        try {
          const p = purchases.get(purchase);
          if (!p || p.id !== purchase) throw new Error("Missing delivery");
          social.record(p, session, recorded, seen);
        } catch {
          defer("invalid-delivery", true);
        }
      }
    });
    social.judge(at);
    // No network wait inside a transaction or before publishing the delivery.
    const results = await Promise.allSettled(
      social.unread(at).map(async (row) => {
        // Always allow the first read for display. Retire expired retries in this bounded page.
        const record =
          row.retry !== 0 && row.deadline !== null && at >= row.deadline
            ? null
            : await card(row.address).catch(() => null);
        if (signal?.aborted) return;
        const readAt = now();
        social.facts(row.purchase, readAwardFacts(record, row.insured), readAt);
        social.judge(readAt);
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
