import { tileName } from "@/lib/cardName";
import { showsNeverShown } from "../../../shared/playerWords";
import type { AwardFacts } from "./facts";

type Rule = {
  id: string;
  version: number;
  starts: number;
  subject: (facts: AwardFacts, sequence: number, best: number | null) => string | null;
  words: (subject: string, page: string) => string;
};

const count = (n: number) => n.toLocaleString("en-US");
const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 6 });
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
    words: (s, page) => `${count(Number(s))}th Pack on ${page}`,
  },
  {
    id: "character",
    version: 1,
    starts: 1,
    subject: (f) => f.character,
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
    words: (s, page) => `Biggest pull on ${page}: $${money(Number(s))}`,
  },
  {
    id: "franchise",
    version: 1,
    starts: 1,
    subject: (f) => f.franchise,
    words: (s, page) => `First ${safe(s, "franchise")} Card on ${page}`,
  },
  { id: "pack", version: 1, starts: 1, subject: () => "pack", words: (_, page) => `First Pack on ${page}` },
];

export type First = { rule: string; subject: string; version: number; starts: number };

export function headline(displayName: string, name: string, grade: number | null, firsts: First[]) {
  const first = firsts[0];
  if (first) {
    const rule = rules.find((r) => r.id === first.rule);
    if (rule) {
      const page = displayName.trim() ? `${safe(displayName, "This community")}'s page` : "this page";
      const words = rule.words(first.subject, page);
      return first.starts === 1 ? words : `${words} since Pack ${count(first.starts)}`;
    }
  }
  const title = safe(tileName(name).name, "Card");
  return grade === null ? title : `${title}, grade ${grade}`;
}
