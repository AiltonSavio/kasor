// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { YoursList } from "../src/components/YoursList";
import { formatDeadline } from "../src/lib/borrow";
import type { Run } from "../src/lib/yoursRuns";
import { buildSections, type OwnedRow, type PerpRow, type YoursRow } from "../src/lib/yoursSections";
import { withData } from "./helpers/dataRoot";

const usdc = (dollars: number) => BigInt(Math.round(dollars * 1_000_000));
const DEC_17 = BigInt(Date.UTC(2026, 11, 17, 12) / 1000);
const otter: OwnedRow = {
  kind: "owned",
  card: "otter",
  name: "Glimmer Otter",
  value: usdc(38),
  status: "On loan",
  owed: usdc(25.25),
  deadline: DEC_17,
};
const heron: OwnedRow = { kind: "owned", card: "heron", name: "Moss Heron", value: usdc(14) };
const beetle: OwnedRow = { kind: "owned", card: "beetle", name: "Tide Beetle", value: usdc(9) };
const RUN: Run[] = [{ cards: ["otter", "heron"] }];

const page = (runs?: Run[], rows: YoursRow[] = [beetle, heron, otter]) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(withData(<YoursList rows={rows} runs={runs} now={0n} />)),
    "text/html",
  );
/** The run's sums, as "label value". */
const tiles = (doc: Document) =>
  [...doc.querySelectorAll("section.yours-run .stat-tile")].map(
    (t) => `${t.querySelector(".stat-label")?.textContent} ${t.querySelector(".stat-value")?.textContent}`,
  );
const names = (section: Element | null) =>
  [...(section?.querySelectorAll(".yours-row") ?? [])].map(
    (r) => r.querySelector(".yours-name")?.textContent,
  );

describe("a run in Your Cards", () => {
  it("shows Ana's Card on loan, then the Card its money ripped, as one run of two packs", () => {
    const run = page(RUN).querySelector("section.yours-run");
    expect(run?.querySelector("h2")?.textContent).toBe("Run · 2 packs");
    expect(names(run)).toEqual(["Glimmer Otter", "Moss Heron"]);
    expect(run?.textContent).toContain("Repay $25.25 by");
    expect(run?.textContent).toContain("Yours, no Loan");
  });

  it("leaves the run's Cards out of Owned, and the other Cards in it", () => {
    expect(names(page(RUN).querySelector('section[aria-labelledby="sec-owned"]'))).toEqual(["Tide Beetle"]);
    expect(names(page().querySelector('section[aria-labelledby="sec-owned"]'))).toHaveLength(3);
  });

  it("sums the run: the Cards held, what its Loans ask back and the first Deadline", () => {
    expect(tiles(page(RUN))).toEqual([
      "Cards held 2",
      "You owe $25.25",
      `First Deadline ${formatDeadline(DEC_17)}`,
    ]);
  });

  it("keeps a ripped Card's own row: a trade on it stays in the run, and its own Loan's debt joins the sum", () => {
    const traded: PerpRow = {
      kind: "perp",
      card: "heron",
      name: "Moss Heron",
      value: usdc(14),
      market: "SOL",
      pnl: 0n,
      owed: usdc(10.1),
      side: "long",
      leverage: 2,
      deadline: DEC_17 - 86_400n,
    };
    const doc = page(RUN, [beetle, traded, otter]);
    expect(names(doc.querySelector("section.yours-run"))).toEqual(["Glimmer Otter", "Moss Heron"]);
    expect(tiles(doc)).toEqual([
      "Cards held 2",
      "You owe $35.35",
      `First Deadline ${formatDeadline(DEC_17 - 86_400n)}`,
    ]);
  });

  it("says a ripped Card has no Loan only when nothing else is said of it: held in custody stays held", () => {
    const held = { ...heron, status: "Held, nothing borrowed" };
    expect(page(RUN, [beetle, held, otter]).querySelector("section.yours-run")?.textContent).toContain(
      "Held, nothing borrowed",
    );
  });

  it("counts the run's Loan in what the Player owes", () => {
    expect(buildSections([otter, heron]).totals.owed).toBe(usdc(25.25));
  });
});
