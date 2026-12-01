// The server's record of each split it signed (ticket 77): one JSON line per split, appended before the Player is handed
// the transaction. The chain holds only hashes of the machine and the question; this file names them.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { SplitRecord } from "./open";

export function splitRecords(file: string) {
  const all = (): SplitRecord[] =>
    existsSync(file)
      ? readFileSync(file, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as SplitRecord)
      : [];
  return {
    put: async (record: SplitRecord) => appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 }),
    /** By the question hash in hex, as the split holds it on chain. */
    byQuestion: (questionHex: string) => all().find((r) => r.question === questionHex),
  };
}
