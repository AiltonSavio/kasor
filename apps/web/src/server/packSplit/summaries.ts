// A split as the app reads it (ticket 77): the chain's split, named by its record, and the outcomes the server saved when it
// confirmed a Card, so a split's page still shows its result after the split's account is closed.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { SplitSummary } from "@/lib/packSplit/types";
import { questionText } from "./pricing";
import type { Confirmation, SplitView } from "./runner";

export function toSummary(view: SplitView): SplitSummary {
  const text = view.question ? questionText(view.question, Number(view.pot) / 1_000_000) : undefined;
  return {
    address: view.address,
    id: view.id.toString(),
    state: view.state,
    machine: view.machine,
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

/** One JSON line per confirmed split: its summary as it was, with the Card and the true answer. */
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
        outcome: { card: confirmation.card, answer: confirmation.answer },
      };
      appendFileSync(file, `${JSON.stringify(summary)}\n`, { mode: 0o600 });
    },
    byAddress: (address: string) => all().find((s) => s.address === address),
  };
}
