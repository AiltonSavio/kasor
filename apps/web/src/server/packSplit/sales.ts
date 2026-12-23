import { createHash } from "node:crypto";
import { seatToken } from "@/lib/packSplit/seatToken";
import { within } from "@/lib/within";
import { openGameSale } from "../checkout/gameSale";
import type { CheckoutPurchase } from "../checkout/session";
import type { CheckoutStore } from "../checkout/store";
import { runnerKey } from "./pages";
import type { splitOutcomes } from "./summaries";

type Outcomes = ReturnType<typeof splitOutcomes>;

export type SplitSalesDeps = {
  outcomes: Pick<Outcomes, "all">;
  /** The handovers this server signed for a Split, whatever became of them. */
  signed: (split: string) => string[];
  /** Undefined while this server keeps no checkouts. */
  store: () => CheckoutStore | undefined;
  /** Who has a Card once the network is final; undefined when it cannot be found. */
  holderOf: (card: string) => Promise<string | undefined>;
  /** When a transaction landed, in Unix milliseconds; undefined until it is final. */
  landedAt: (signature: string) => Promise<number | undefined>;
  /** When the Split's account was last in a transaction, in Unix milliseconds. */
  movedAt: (split: string) => Promise<number | undefined>;
  now: () => number;
  alert: (event: string, detail?: Record<string, unknown>) => void;
};

const PULL = /^split:([1-9A-HJ-NP-Za-km-z]{32,44}):([1-9A-HJ-NP-Za-km-z]{32,44})$/;
/** How long a Card nobody can be found to hold is looked for, before it waits for the next start. */
const GIVE_UP_MS = 60 * 60_000;
/** The longest a sale waits for the Card's name. */
const NAME_WAIT_MS = 1_500;

/**
 * A Pack Split's Card is sold through the same checkout as a room's (ADR 0031): opened once the Card is with the holder
 * of the true Answer, for the token that Player plays for. It works from the stored outcomes, so a
 * Split that finished before this server started gets its checkout too.
 */
export function splitSales(deps: SplitSalesDeps) {
  const opened = new Set<string>();
  const missed = new Map<string, number>();
  const said = new Set<string>();
  async function handedOverAt(split: string, handover: string | undefined) {
    for (const signature of new Set([...(handover ? [handover] : []), ...deps.signed(split)])) {
      const at = await deps.landedAt(signature);
      if (at !== undefined) return at;
    }
    // No handover on file landed: the outcome was read from the chain, just before the Split was closed.
    return deps.movedAt(split);
  }
  return async function tick() {
    const store = deps.store();
    if (!store) return;
    for (const { address: split, answers, context, machine, outcome, score } of deps.outcomes.all()) {
      if (opened.has(split)) continue;
      const id = createHash("sha256").update(`split:${split}`).digest("hex").slice(0, 32);
      const winner = outcome && answers[outcome.answer]?.holder;
      if (!winner || store.get(id)) {
        opened.add(split);
        continue;
      }
      const { card } = outcome;
      const since = missed.get(split) ?? deps.now();
      missed.set(split, since);
      if (deps.now() - since > GIVE_UP_MS) {
        opened.add(split); // the next start tries again
        deps.alert("split-card-without-checkout", { split, card });
        continue;
      }
      try {
        const holder = await deps.holderOf(card);
        // The network, or an index that trails it, still shows the Card in the Split.
        if (!holder || holder === split) continue;
        const at = await handedOverAt(split, score && "scored" in score ? score.scored.handover : undefined);
        if (at === undefined) continue;
        openGameSale(
          store,
          {
            id,
            wallet: winner,
            mint: seatToken({ context, answers }, outcome.answer),
            holds: holder === winner,
            packs: machine ? [machine] : [],
            pull: `split:${split}:${card}`,
          },
          at,
        );
        opened.add(split);
      } catch (error) {
        const detail = { split, error: String(error) };
        const text = JSON.stringify(detail);
        if (!said.has(text)) deps.alert("split-card-checkout", detail);
        said.add(text);
      }
    }
  };
}

/** A Pack Split's pull as the checkout reads a Purchase, or nothing for any other id. */
export async function splitPurchase(
  outcomes: Pick<Outcomes, "byAddress"> | undefined,
  id: string,
  /** The Card's name and picture: a Split's outcome keeps neither. */
  named: (card: string) => Promise<{ name: string; imageUrl: string | null } | undefined>,
): Promise<CheckoutPurchase | undefined> {
  const [, split, card] = PULL.exec(id) ?? [];
  const row = split ? outcomes?.byAddress(split) : undefined;
  const wallet = row?.outcome && row.answers[row.outcome.answer]?.holder;
  if (!wallet || row.outcome?.card !== card) return;
  const { rarity, standard } = row.outcome;
  const scored = row.score && "scored" in row.score ? row.score.scored : undefined;
  // Nothing is decided by it, so a record that cannot be read never stops a sale.
  const shown = await within(NAME_WAIT_MS, named(card), "the Card's record took too long").catch(
    () => undefined,
  );
  return {
    wallet,
    packType: row.machine ?? null,
    // The Player paid for an Answer, not this Pack's price.
    price: null,
    payment: "paid",
    delivered: true,
    signature: null,
    ...(standard && { cardStandard: standard }),
    card: { address: card, name: shown?.name ?? "Card", imageUrl: shown?.imageUrl ?? null },
    pulled: {
      ...(rarity && { rarity }),
      ...(scored && { insuredValue: scored.insuredValueCents / 100 }),
    },
  };
}

/** The finished Splits of the lane this process runs, for the routes' own copy of this module. */
export const laneOutcomes = () =>
  (globalThis as { [runnerKey]?: { outcomes?: Outcomes } })[runnerKey]?.outcomes;
