import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address } from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SplitView } from "../src/server/packSplit/runner";
import { splitOutcomes } from "../src/server/packSplit/summaries";

const NOW = 1_800_000_000;
const ANA = "Ana1111111111111111111111111111111111111111";
const BEN = "Ben1111111111111111111111111111111111111111";
const CARD = address("eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9");
const HELD = { standard: "core", address: CARD, ruleSet: null } as const;
const view: SplitView = {
  address: "Split11111111111111111111111111111111111111",
  id: 7n,
  state: "Paid",
  machine: "pokemon_50",
  question: "types",
  bounds: [],
  buybackBps: 8_500,
  ccFeePayer: "Payer11111111111111111111111111111111111111",
  pot: 50_000_000n,
  answers: [
    { price: 1n, holder: ANA, refunded: false },
    { price: 1n, holder: BEN, refunded: false },
  ],
  memo: "cc-1:open",
  joinDeadline: NOW - 600,
  buyDeadline: NOW + 600,
  decideDeadline: NOW + 86_400,
};
const confirmed = { answer: 1, card: HELD, deliverySignature: "delivery" };

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "split-outcomes-"));
  file = join(dir, "outcomes.jsonl");
});
afterEach(() => rmSync(dir, { recursive: true }));
const rows = () => readFileSync(file, "utf8").split("\n").filter(Boolean);

describe("a Split's stored outcome", () => {
  it("is one row however often it is put, in this process or the next", () => {
    const outcomes = splitOutcomes(file);
    expect(outcomes.has(view.address)).toBe(false);
    outcomes.put(view, confirmed);
    outcomes.put(view, { ...confirmed, answer: 0 });
    expect(outcomes.has(view.address)).toBe(true);
    const restarted = splitOutcomes(file);
    restarted.put({ ...view, state: "Done" }, confirmed);
    expect(rows()).toHaveLength(1);
    expect(restarted.all()).toHaveLength(1);
    expect(restarted.byAddress(view.address)?.outcome).toMatchObject({ card: CARD, answer: 1 });
  });

  it("starts a new line after a row a crash cut short, so the next row is not lost with it", () => {
    writeFileSync(file, '{"address":"torn","outc');
    splitOutcomes(file).put(view, confirmed);
    expect(splitOutcomes(file).byAddress(view.address)?.outcome).toMatchObject({ card: CARD, answer: 1 });
  });

  it("reads a file that holds a Split twice as that Split's first row", () => {
    const outcomes = splitOutcomes(file);
    outcomes.put(view, confirmed);
    const row = rows()[0];
    const doubled = join(dir, "doubled.jsonl");
    writeFileSync(doubled, `${row}\n${row}\n`);
    expect(splitOutcomes(doubled).all()).toHaveLength(1);
  });

  it("keeps a reimbursed Split as reimbursed, with no Card", () => {
    const outcomes = splitOutcomes(file);
    const reimbursed: SplitView = {
      ...view,
      state: "Reimbursed",
      answers: view.answers.map((a) => ({ ...a, refunded: true })),
    };
    outcomes.put(reimbursed);
    outcomes.put(reimbursed);
    expect(rows()).toHaveLength(1);
    const stored = splitOutcomes(file).byAddress(view.address);
    expect(stored).toMatchObject({ state: "Reimbursed", score: { unscored: "reimbursed" } });
    expect(stored?.outcome).toBeUndefined();
  });

  it("keeps a Split whose handover only the chain remembers, by the chain's Card and Answer", () => {
    const outcomes = splitOutcomes(file);
    outcomes.put({ ...view, state: "Done" }, { answer: 0, card: { address: CARD } });
    expect(splitOutcomes(file).byAddress(view.address)).toMatchObject({
      state: "Closed",
      outcome: { card: CARD, answer: 0 },
      score: { unscored: "no-page-context" },
    });
  });
});
