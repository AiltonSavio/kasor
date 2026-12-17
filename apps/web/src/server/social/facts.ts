import { cardTitle, speciesOf } from "../packSplit/answers";

export type AwardFacts = {
  grade: number | null;
  franchise: string | null;
  character: string | null;
  insuredValue: number | null;
};
const graders = new Set(["PSA", "CGC", "BGS", "SGC", "TAG", "ACE", "HGA", "CSG"]);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function awardFacts(record: unknown, insuredValue: number | null): AwardFacts {
  const r = (record && typeof record === "object" ? record : {}) as Record<string, unknown>;
  const category = text(r.category);
  const gradingCompany = text(r.gradingCompany).toUpperCase();
  const grade = typeof r.grade === "number" ? String(r.grade) : text(r.grade);
  const score = Number(
    /^(?:(?:GEM[- ]MT|GEM MINT|MINT|NM-MT|NM|EX-MT|EX|VG-EX|VG|GOOD|FR|PR|PRISTINE) )?(10|[1-9](?:\.5)?)$/i.exec(
      grade,
    )?.[1],
  );
  const name = cardTitle(text(r.itemName));
  return {
    grade: graders.has(gradingCompany) && score > 0 && score <= 10 ? score : null,
    franchise: category || null,
    character: speciesOf({ name, category }) ?? null,
    insuredValue,
  };
}

/** A missing or malformed response is still waiting for a read. A real record can have unknown facts. */
export function readAwardFacts(record: unknown, insuredValue: number | null) {
  const facts = awardFacts(record, insuredValue);
  return facts.grade !== null || facts.franchise !== null ? facts : null;
}
