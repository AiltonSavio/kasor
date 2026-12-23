import { existsSync, readFileSync } from "node:fs";
import type { SplitSummary } from "@/lib/packSplit/types";
import { questionText } from "./pricing";
import { appendRow } from "./records";
import type { Decided, SplitView } from "./runner";
import { splitScore } from "./score";

export function toSummary(view: SplitView): SplitSummary {
  const text = view.question
    ? questionText(view.question, Number(view.pot) / 1_000_000, view.cuts)
    : undefined;
  return {
    address: view.address,
    id: view.id.toString(),
    state: view.state,
    machine: view.machine,
    ...(view.context && { context: view.context }),
    question: view.question,
    title: text?.title ?? "Pack Split",
    answers: view.answers.map((a, i) => ({
      label: text?.answers[i] ?? `Answer ${i + 1}`,
      price: a.price.toString(),
      ...(a.holder === undefined ? {} : { holder: a.holder }),
      refunded: a.refunded,
      ...(a.token && { token: a.token }),
      ...(a.tokenUnread && { tokenUnread: true }),
    })),
    joinDeadline: view.joinDeadline,
    buyDeadline: view.buyDeadline,
    decideDeadline: view.decideDeadline,
  };
}

/**
 * The finished Splits on file, one row each: a handed-over Split with its Card and Answer, a reimbursed one without.
 * `put` keeps a Split's first row, so a handover found twice is stored once.
 */
export function splitOutcomes(file: string) {
  let loaded: Map<string, SplitSummary> | undefined;
  const ensureLoaded = () => {
    if (loaded) return loaded;
    loaded = new Map();
    if (existsSync(file)) {
      for (const line of readFileSync(file, "utf8").split("\n")) {
        try {
          const s = JSON.parse(line) as SplitSummary | null;
          if (s && typeof s.address === "string" && (s.outcome || s.score) && !loaded.has(s.address))
            loaded.set(s.address, s);
        } catch {}
      }
    }
    return loaded;
  };
  return {
    has: (address: string) => ensureLoaded().has(address),
    /** `decided`: the Card and the Answer it made true; none for a reimbursed Split. */
    put: (view: SplitView, decided?: Decided) => {
      const kept = ensureLoaded();
      if (kept.has(view.address)) return;
      if (!decided && view.state !== "Reimbursed")
        throw new Error(`split ${view.id} is ${view.state} and has no decided Card to store`);
      const summary: SplitSummary = {
        ...toSummary(view),
        ...(decided && { state: "Closed" as const }),
        score: splitScore(view, decided),
        ...(decided && {
          outcome: {
            card: decided.card.address,
            answer: decided.answer,
            ...(decided.card.standard && { standard: decided.card.standard }),
            ...(decided.rarity !== undefined && { rarity: decided.rarity }),
            ...(decided.evidence ? { population: decided.evidence.population } : {}),
          },
        }),
      };
      appendRow(file, JSON.stringify(summary));
      kept.set(summary.address, summary);
    },
    all: () => [...ensureLoaded().values()],
    byAddress: (address: string) => ensureLoaded().get(address),
  };
}
