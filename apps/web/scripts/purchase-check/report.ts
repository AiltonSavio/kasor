/** What one purchase check found, as lines a person reads and one line a machine alerts on. */

export type StepState = "pass" | "fail" | "skip";
export type Step = {
  state: StepState;
  /** What was tried: "the sheet lists BRS". */
  what: string;
  /** What came of it. For a failure, the words the buyer would read where there are any. */
  words: string;
};
export type PathReport = { path: string; steps: Step[] };

/** Thrown by a step that cannot go on: the path ends there and is reported up to it. */
export class Stopped extends Error {
  constructor(
    readonly what: string,
    words: string,
    readonly state: "fail" | "skip" = "fail",
  ) {
    super(words);
  }
}

/** Collects one path's steps. A path that throws ends with that as its failure. */
export async function runPath(
  path: string,
  walk: (say: (state: StepState, what: string, words: string) => void) => Promise<void>,
): Promise<PathReport> {
  const steps: Step[] = [];
  try {
    await walk((state, what, words) => steps.push({ state, what, words }));
  } catch (error) {
    if (error instanceof Stopped) steps.push({ state: error.state, what: error.what, words: error.message });
    else steps.push({ state: "fail", what: "the check itself", words: wordsOf(error) });
  }
  return { path, steps };
}

export const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const failed = (reports: PathReport[]) =>
  reports.flatMap((r) => r.steps.filter((s) => s.state === "fail").map((step) => ({ path: r.path, step })));

const MARK: Record<StepState, string> = { pass: "PASS", fail: "FAIL", skip: "SKIP" };

export function printed(reports: PathReport[], seconds: number): string {
  const lines: string[] = [];
  for (const report of reports) {
    lines.push(report.path);
    for (const step of report.steps) lines.push(`  ${MARK[step.state]}  ${step.what}: ${step.words}`);
    lines.push("");
  }
  const failures = failed(reports);
  const skipped = reports.flatMap((r) => r.steps).filter((s) => s.state === "skip").length;
  lines.push(
    failures.length
      ? `FAIL: ${failures.length} step${failures.length === 1 ? "" : "s"} failed in ${seconds.toFixed(0)} s. Nothing was signed or sent.`
      : `PASS: ${reports.length} path${reports.length === 1 ? "" : "s"} in ${seconds.toFixed(0)} s${skipped ? `, ${skipped} step${skipped === 1 ? "" : "s"} not run` : ""}. Nothing was signed or sent.`,
  );
  return lines.join("\n");
}

/** The line the operator's alert follower reads from the journal: the first failure, and how many there were. */
export function alertLine(reports: PathReport[], commit: string | undefined): string | undefined {
  const failures = failed(reports);
  const first = failures[0];
  if (!first) return undefined;
  return JSON.stringify({
    level: "error",
    msg: "purchase-check-failed",
    commit: commit ?? "unknown",
    path: first.path,
    step: first.step.what,
    words: first.step.words,
    failures: failures.length,
  });
}
