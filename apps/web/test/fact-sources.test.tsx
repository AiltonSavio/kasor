import { describe, expect, it } from "vitest";
import { factSources } from "../src/lib/factSources";

const CC = "Collector Crypt";

describe("the source of a Card's facts is said once", () => {
  it("names the shared source once and leaves the rows that share it without a source line", () => {
    const facts = ["Set", "Year", "Grade", "Cert number", "Insured value"].map(() => ({ source: CC }));
    expect(factSources(facts)).toEqual({
      common: CC,
      own: [undefined, undefined, undefined, undefined, undefined],
    });
  });

  it("keeps a source line only on a fact from somewhere else", () => {
    const facts = [
      { source: CC },
      { source: CC },
      { source: "Gemrate through Collector Crypt" },
      { source: CC },
    ];
    expect(factSources(facts)).toEqual({
      common: CC,
      own: [undefined, undefined, "Gemrate through Collector Crypt", undefined],
    });
  });

  it("has nothing to name with no facts", () => {
    expect(factSources([])).toEqual({ common: undefined, own: [] });
  });
});
