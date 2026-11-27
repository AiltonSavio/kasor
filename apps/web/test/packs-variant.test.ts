import { describe, expect, it } from "vitest";
import { packsVariant } from "@/lib/packsVariant";

describe("packsVariant", () => {
  it("floats the packs by default", () => {
    expect(packsVariant("")).toBe("free");
    expect(packsVariant("?x=1")).toBe("free");
  });

  it("puts the packs in cases only for packs=case", () => {
    expect(packsVariant("?packs=case")).toBe("case");
    expect(packsVariant("?a=1&packs=case")).toBe("case");
  });

  it("falls back to floating for anything else", () => {
    expect(packsVariant("?packs=free")).toBe("free");
    expect(packsVariant("?packs=CASE")).toBe("free");
    expect(packsVariant("?packs=")).toBe("free");
  });
});
