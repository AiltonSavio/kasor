// The server's record of each split it signed (ticket 77): one JSON line per split, appended before the Player is handed
// the transaction. The chain holds only hashes of the machine and the question; this file names them. A line that cannot
// be read is skipped and reported: the runner refunds and reimburses from the chain alone, so one bad line never stops it.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { SplitRecord } from "./open";
import type { BuyTries } from "./runner";

export function splitRecords(
  file: string,
  alert: (event: string, detail?: Record<string, unknown>) => void = () => {},
) {
  const all = (): SplitRecord[] => {
    let text = "";
    try {
      text = existsSync(file) ? readFileSync(file, "utf8") : "";
    } catch (error) {
      // no record is read: the runner still refunds and reimburses from the chain alone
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
    /** By the question hash in hex, as the split holds it on chain. */
    byQuestion: (questionHex: string) => all().find((r) => r.question === questionHex),
  };
}

/** How many packs each split has asked for, by split address, kept in one small JSON file across restarts. */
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
    // counts that cannot be read are not reset to zero: no split asks for another pack until a person looks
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
