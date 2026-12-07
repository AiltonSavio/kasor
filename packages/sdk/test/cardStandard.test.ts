import { describe, expect, it } from "vitest";
import {
  type CardStandard,
  cardStandardOf,
  quoteStandardName,
  STANDARD_COMPRESSED,
  STANDARD_CORE,
  STANDARD_LEGACY,
  STANDARD_PNFT,
} from "../src";

describe("the Card standard has one spelling", () => {
  it("reads the number a Loan records", () => {
    expect(cardStandardOf(STANDARD_CORE)).toBe("core");
    expect(cardStandardOf(STANDARD_PNFT)).toBe("pnft");
    expect(cardStandardOf(STANDARD_LEGACY)).toBe("legacy");
    expect(cardStandardOf(STANDARD_COMPRESSED)).toBe("compressed");
  });

  it("knows no standard for a number the program does not define", () => {
    expect(cardStandardOf(4)).toBeUndefined();
    expect(cardStandardOf(255)).toBeUndefined();
  });

  it("gives the name Collector Crypt's Quote uses", () => {
    const names: Record<CardStandard, string> = {
      core: "core",
      pnft: "pnft",
      legacy: "nft",
      compressed: "cnft-core",
    };
    for (const [standard, name] of Object.entries(names))
      expect(quoteStandardName(standard as CardStandard)).toBe(name);
  });
});
