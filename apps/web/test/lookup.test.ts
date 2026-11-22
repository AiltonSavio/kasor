import { describe, expect, it } from "vitest";
import { parseLookupTable } from "../src/lib/lookupTable";
import account from "./fixtures/lookup-table-account.json";

describe("parseLookupTable (the real devnet Settle table)", () => {
  const addresses = parseLookupTable(Uint8Array.from(Buffer.from(account.result.value.data[0], "base64")));
  it("reads every address in order", () => {
    expect(addresses).toHaveLength(18);
    expect(addresses).toContain("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");
    expect(addresses).toContain("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
  });
  it("refuses data that is not a table", () => {
    expect(() => parseLookupTable(new Uint8Array(60))).toThrow();
  });
});
