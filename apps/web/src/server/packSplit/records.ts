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
    if (!existsSync(file)) return [];
    const records: SplitRecord[] = [];
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (!line) return;
        try {
          records.push(JSON.parse(line) as SplitRecord);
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
export function buyTriesFile(file: string) {
  let tries: Record<string, BuyTries> = {};
  try {
    if (existsSync(file)) tries = JSON.parse(readFileSync(file, "utf8")) as Record<string, BuyTries>;
  } catch {
    tries = {};
  }
  return {
    get: (split: string) => tries[split],
    set: (split: string, value: BuyTries) => {
      tries[split] = value;
      writeFileSync(`${file}.next`, JSON.stringify(tries), { mode: 0o600 });
      renameSync(`${file}.next`, file);
    },
  };
}
