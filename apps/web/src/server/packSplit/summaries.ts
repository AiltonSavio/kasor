import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { SplitSummary } from "@/lib/packSplit/types";
import { questionText } from "./pricing";
import type { Confirmation, SplitView } from "./runner";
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
    })),
    joinDeadline: view.joinDeadline,
    buyDeadline: view.buyDeadline,
    decideDeadline: view.decideDeadline,
  };
}

export function splitOutcomes(file: string) {
  let loaded: { list: SplitSummary[]; byAddress: Map<string, SplitSummary> } | undefined;
  const ensureLoaded = () => {
    if (loaded) return loaded;
    const list: SplitSummary[] = [];
    const byAddress = new Map<string, SplitSummary>();
    if (existsSync(file)) {
      for (const line of readFileSync(file, "utf8").split("\n")) {
        try {
          const s = JSON.parse(line) as SplitSummary | null;
          if (s && typeof s.address === "string" && s.outcome) {
            list.push(s);
            if (!byAddress.has(s.address)) byAddress.set(s.address, s);
          }
        } catch {}
      }
    }
    loaded = { list, byAddress };
    return loaded;
  };
  return {
    put: (view: SplitView, confirmation: Confirmation) => {
      const summary: SplitSummary = {
        ...toSummary(view),
        state: "Closed",
        score: splitScore(view, confirmation),
        outcome: {
          card: confirmation.card.address,
          answer: confirmation.answer,
          standard: confirmation.card.standard,
          rarity: confirmation.rarity,
          ...(confirmation.evidence ? { population: confirmation.evidence.population } : {}),
        },
      };
      appendFileSync(file, `${JSON.stringify(summary)}\n`, { mode: 0o600 });
      if (loaded) {
        loaded.list.push(summary);
        if (!loaded.byAddress.has(summary.address)) loaded.byAddress.set(summary.address, summary);
      }
    },
    all: () => [...ensureLoaded().list],
    byAddress: (address: string) => ensureLoaded().byAddress.get(address),
  };
}
