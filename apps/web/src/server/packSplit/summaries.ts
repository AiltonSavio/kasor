import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { SplitSummary } from "@/lib/packSplit/types";
import { questionText } from "./pricing";
import type { Confirmation, SplitView } from "./runner";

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
  const all = (): SplitSummary[] => {
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line) => {
        try {
          const s = JSON.parse(line) as SplitSummary | null;
          return s && typeof s.address === "string" && s.outcome ? [s] : [];
        } catch {
          return [];
        }
      });
  };
  return {
    put: (view: SplitView, confirmation: Confirmation) => {
      const summary: SplitSummary = {
        ...toSummary(view),
        state: "Closed",
        outcome: {
          card: confirmation.card.address,
          answer: confirmation.answer,
          standard: confirmation.card.standard,
          rarity: confirmation.rarity,
          ...(confirmation.evidence ? { population: confirmation.evidence.population } : {}),
        },
      };
      appendFileSync(file, `${JSON.stringify(summary)}\n`, { mode: 0o600 });
    },
    all,
    byAddress: (address: string) => all().find((s) => s.address === address),
  };
}
