import { tileName } from "@/lib/cardName";
import { soldDollars } from "@/lib/money";
import { showsNeverShown } from "../../../shared/playerWords";
import { speciesWords } from "../packSplit/answers";
import type { AwardFacts } from "./facts";

type Rule = {
  id: string;
  version: number;
  starts: number;
  subject: (facts: AwardFacts, sequence: number, best: number | null) => string | null;
  words: (subject: string, page: string) => string;
};

const count = (n: number) => n.toLocaleString("en-US");
export function ordinal(n: number) {
  const last = Math.abs(n) % 100;
  const suffix =
    last >= 11 && last <= 13
      ? "th"
      : (({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[last % 10] ?? "th");
  return count(n) + suffix;
}
function cap(value: string, limit: number) {
  const chars = Array.from(value);
  return chars.length > limit ? `${chars.slice(0, limit - 1).join("")}…` : value;
}
function clean(value: string, fallback: string, limit = 32) {
  const text = value
    .replace(/\s+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}@]/gu, "")
    .replace(/:\/+/g, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return cap(safe(text, fallback), limit);
}
const canonical = (value: string | null) => (value ? speciesWords(value).join("") || null : null);
const safe = (value: string, fallback: string) =>
  !value.trim() || showsNeverShown(value) || /collector(?:\s|&nbsp;)*crypt/i.test(value)
    ? fallback
    : value.trim();

// Table order is headline priority. Each award keeps its original rank.
export const rules: readonly Rule[] = [
  {
    id: "round",
    version: 1,
    starts: 1,
    subject: (_, n) => (n === 100 || n === 500 || n % 1000 === 0 ? String(n) : null),
    words: (s, page) => `${ordinal(Number(s))} Pack on ${page}`,
  },
  {
    id: "character",
    version: 1,
    starts: 1,
    subject: (f) => canonical(f.character),
    words: (s, page) => `First ${s[0].toUpperCase() + s.slice(1)} pulled on ${page}`,
  },
  {
    id: "grade",
    version: 1,
    starts: 1,
    subject: (f) => (f.grade === 10 ? "10" : null),
    words: (_, page) => `First grade 10 on ${page}`,
  },
  {
    id: "biggest",
    version: 1,
    starts: 1,
    subject: ({ insuredValue: v }, _, best) => (v !== null && (best === null || v > best) ? String(v) : null),
    words: (s, page) => `Biggest pull on ${page}: ${soldDollars(BigInt(Math.round(Number(s) * 1e6)))}`,
  },
  {
    id: "franchise",
    version: 1,
    starts: 1,
    subject: (f) => canonical(f.franchise),
    words: (s, page) => `First ${safe(s, "franchise")} Card on ${page}`,
  },
  { id: "pack", version: 1, starts: 1, subject: () => "pack", words: (_, page) => `First Pack on ${page}` },
];

export function rulesAt(sequence: number) {
  const active = new Map<string, Rule>();
  for (const rule of rules) {
    if (sequence >= rule.starts && rule.version > (active.get(rule.id)?.version ?? 0))
      active.set(rule.id, rule);
  }
  return [...active.values()];
}

export type First = { rule: string; display?: string; subject: string; version: number; starts: number };

export function headline(displayName: string, name: string, grade: number | null, firsts: First[]) {
  const first = firsts[0];
  if (first) {
    const rule = rules.find((r) => r.id === first.rule && r.version === first.version);
    if (rule) {
      const name = clean(displayName, "");
      const page = name ? `${name}'s page` : "this page";
      const words = rule.words(clean(first.display ?? first.subject, "Card"), page);
      return cap(first.starts === 1 ? words : `${words} since Pack ${count(first.starts)}`, 120);
    }
  }
  const title = clean(tileName(name).name, "Card", 120);
  return cap(grade === null ? title : `${title}, grade ${grade}`, 120);
}
