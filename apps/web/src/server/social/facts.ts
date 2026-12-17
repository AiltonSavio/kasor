import { cardTitle, speciesOf, speciesWords } from "../packSplit/answers";

export type AwardFacts = {
  grade: number | null;
  franchise: string | null;
  character: string | null;
  insuredValue: number | null;
};
const scales: Readonly<Record<string, readonly number[]>> = {
  PSA: [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 10],
  BGS: halfGrades(),
  BVG: halfGrades(),
  CGC: halfGrades(),
  SGC: halfGrades(),
};
function halfGrades() {
  return Array.from({ length: 19 }, (_, i) => 1 + i / 2);
}

const descriptions = new Map<string, number>([
  ["PR", 1],
  ["POOR", 1],
  ["FR", 1.5],
  ["FAIR", 1.5],
  ["GOOD", 2],
  ["GD", 2],
  ["VG", 3],
  ["VG EX", 4],
  ["EX", 5],
  ["EX MT", 6],
  ["NM", 7],
  ["NM MT", 8],
  ["MINT", 9],
  ["MT", 9],
  ["MINT+", 9.5],
  ["MT+", 9.5],
]);
function gradeOf(company: string, label: string) {
  const match = /^(?:(.+) )?(10|[1-9](?:\.5)?)$/.exec(label);
  if (!match || !Object.hasOwn(scales, company)) return null;
  const score = Number(match[2]);
  if (!scales[company].includes(score)) return null;
  if (!match[1]) return score;
  const description = match[1].toUpperCase().replaceAll("-", " ");
  const beckett = company === "BGS" || company === "BVG";
  if (description === "GEM MT" || description === "GEM MINT")
    return score === (beckett ? 9.5 : 10) ? score : null;
  if (description === "PRISTINE" || description === "PRI")
    return company !== "PSA" && score === 10 ? score : null;
  return descriptions.get(description) === score ? score : null;
}
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function awardFacts(record: unknown, insuredValue: number | null): AwardFacts {
  const r = (record && typeof record === "object" ? record : {}) as Record<string, unknown>;
  const category = text(r.category);
  const gradingCompany = text(r.gradingCompany).toUpperCase();
  const grade = typeof r.grade === "number" ? String(r.grade) : text(r.grade);
  const name = cardTitle(text(r.itemName));
  return {
    grade: gradeOf(gradingCompany, grade),
    franchise: category || null,
    character: speciesOf({ name, category: speciesWords(category).join("-") }) ?? null,
    insuredValue,
  };
}

/** A missing or malformed response is still waiting for a read. A real record can have unknown facts. */
export function readAwardFacts(record: unknown, insuredValue: number | null) {
  const facts = awardFacts(record, insuredValue);
  return facts.grade !== null || facts.franchise !== null ? facts : null;
}
