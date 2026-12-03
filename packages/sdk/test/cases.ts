// Shared cases (ADR 0008): one JSON file per program rule in programs/kasor/tests/cases, run here and by the program's Rust
// test. Each case's `given` is laid over the file's `defaults`, one level deep. Every number is read as a bigint, exactly.
import { readFileSync } from "node:fs";

export type CaseValue = bigint | string | boolean | null | CaseValue[] | { [key: string]: CaseValue };
export type CaseObject = { [key: string]: CaseValue };
export type SharedCase = { name: string; given: CaseObject; expect: CaseObject; [key: string]: CaseValue };

const exactNumbers = (_key: string, value: unknown, context?: { source: string }) =>
  typeof value === "number" && context ? BigInt(context.source) : value;

const isObject = (v: CaseValue | undefined): v is CaseObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function laidOver(defaults: CaseObject, given: CaseObject): CaseObject {
  const out: CaseObject = { ...defaults };
  for (const [key, value] of Object.entries(given)) {
    const under = defaults[key];
    out[key] = isObject(under) && isObject(value) ? { ...under, ...value } : value;
  }
  return out;
}

export function readCases(rule: string): SharedCase[] {
  const url = new URL(`../../../programs/kasor/tests/cases/${rule}.json`, import.meta.url);
  const file = JSON.parse(readFileSync(url, "utf8"), exactNumbers as never) as {
    defaults: CaseObject;
    cases: SharedCase[];
  };
  return file.cases.map((c) => ({ ...c, given: laidOver(file.defaults, c.given) }));
}
