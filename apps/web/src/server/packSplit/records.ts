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

/**
 * Every handover the server signed, written before it is sent. A split is closed only after its outcome is stored, and
 * a handover whose answer never came is found again here by its signature.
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
        const h = JSON.parse(line) as Omit<SplitHandover, "lastValidBlockHeight"> & {
          lastValidBlockHeight: string;
        };
        if (typeof h.split !== "string" || typeof h.signature !== "string" || !h.confirmation)
          throw new Error("not a handover");
        loaded?.push({ ...h, lastValidBlockHeight: BigInt(h.lastValidBlockHeight) });
      } catch {
        alert("split-handover-unreadable", { line: i + 1 });
      }
    });
    return loaded;
  };
  return {
    put: (handover: SplitHandover) => {
      const kept = all();
      const line = { ...handover, lastValidBlockHeight: handover.lastValidBlockHeight.toString() };
      appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
      kept.push(handover);
    },
    of: (split: string) => all().filter((h) => h.split === split),
  };
}
