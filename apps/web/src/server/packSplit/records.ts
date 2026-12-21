import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { SplitRecord } from "./open";
import type { BuyTries, SplitHandover } from "./runner";

export function splitRecords(
  file: string,
  alert: (event: string, detail?: Record<string, unknown>) => void = () => {},
) {
  const all = (): SplitRecord[] => {
    let text = "";
    try {
      text = existsSync(file) ? readFileSync(file, "utf8") : "";
    } catch (error) {
      alert("split-records-unreadable", { error: String(error) });
      return [];
    }
    const records: SplitRecord[] = [];
    text.split("\n").forEach((line, i) => {
      if (!line) return;
      try {
        const r = JSON.parse(line) as Partial<SplitRecord> | null;
        if (
          typeof r?.question !== "string" ||
          typeof r.machine !== "string" ||
          typeof r.questionId !== "string"
        ) {
          throw new Error("not a split record");
        }
        records.push(r as SplitRecord);
      } catch {
        alert("split-record-unreadable", { line: i + 1 });
      }
    });
    return records;
  };
  return {
    put: async (record: SplitRecord) => appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 }),
    byQuestion: (questionHex: string) => all().find((r) => r.question === questionHex),
  };
}

export function buyTriesFile(
  file: string,
  alert: (event: string, detail?: Record<string, unknown>) => void = () => {},
) {
  let tries: Record<string, BuyTries> = {};
  let broken = false;
  try {
    if (existsSync(file)) tries = JSON.parse(readFileSync(file, "utf8")) as Record<string, BuyTries>;
    const sound = (t: Partial<BuyTries> | null) =>
      Number.isSafeInteger(t?.count) &&
      (t?.count ?? -1) >= 0 &&
      Number.isFinite(t?.nextAt) &&
      typeof t?.gaveUp === "boolean";
    if (
      typeof tries !== "object" ||
      tries === null ||
      Array.isArray(tries) ||
      !Object.values(tries).every(sound)
    ) {
      throw new Error("a split's count is not a whole number of tries");
    }
  } catch (error) {
    broken = true;
    alert("split-tries-unreadable", { error: String(error) });
  }
  return {
    get: (split: string): BuyTries | undefined =>
      broken ? { count: Number.POSITIVE_INFINITY, nextAt: 0, gaveUp: true } : tries[split],
    set: (split: string, value: BuyTries) => {
      if (broken) return;
      tries[split] = value;
      writeFileSync(`${file}.next`, JSON.stringify(tries), { mode: 0o600 });
      renameSync(`${file}.next`, file);
    },
  };
}

/** Appends one row to a JSON-lines file, on a line of its own even after a row a crash cut short. */
export function appendRow(file: string, row: string) {
  const torn = existsSync(file) && !/(^|\n)$/.test(readFileSync(file, "utf8"));
  appendFileSync(file, `${torn ? "\n" : ""}${row}\n`, { mode: 0o600 });
}

const withBigints = (_: string, v: unknown) => (typeof v === "bigint" ? { $bigint: v.toString() } : v);
const bigintsBack = (_: string, v: unknown) => {
  const big = (v as { $bigint?: unknown } | null)?.$bigint;
  return typeof big === "string" ? BigInt(big) : v;
};

/**
 * Every handover the server signed, with the split as it was read then, written before it is sent. A handover whose
 * answer never came is found again here by its signature, and its outcome is stored from this row.
 */
export function splitHandovers(
  file: string,
  alert: (event: string, detail?: Record<string, unknown>) => void = () => {},
) {
  let loaded: SplitHandover[] | undefined;
  const all = () => {
    if (loaded) return loaded;
    loaded = [];
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    text.split("\n").forEach((line, i) => {
      if (!line) return;
      try {
        const h = JSON.parse(line, bigintsBack) as Partial<SplitHandover> | null;
        if (
          typeof h?.view?.address !== "string" ||
          typeof h.signature !== "string" ||
          typeof h.lastValidBlockHeight !== "bigint" ||
          !h.confirmation
        )
          throw new Error("not a handover");
        loaded?.push(h as SplitHandover);
      } catch {
        alert("split-handover-unreadable", { line: i + 1 });
      }
    });
    return loaded;
  };
  return {
    put: (handover: SplitHandover) => {
      const kept = all();
      appendRow(file, JSON.stringify(handover, withBigints));
      kept.push(handover);
    },
    all,
  };
}
