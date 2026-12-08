import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { coreCollectionFrozen } from "../src/coreAsset";

/** Where Collector Crypt's dumped collection keeps its permanent freeze delegate's `frozen` flag. */
const COLLECTION_FROZEN_AT = 140;

/** Collector Crypt's Core collection as dumped from devnet. */
const dumped = (): Uint8Array => {
  const path = fileURLToPath(
    new URL("../../../programs/kasor/tests/fixtures/cnft/collection.json", import.meta.url),
  );
  return new Uint8Array(Buffer.from(JSON.parse(readFileSync(path, "utf8")).data, "base64"));
};

describe("whether a Core collection freezes every Card in it", () => {
  it("is not frozen as dumped, and frozen once its permanent freeze delegate says so", () => {
    const collection = dumped();
    expect(coreCollectionFrozen(collection)).toBe(false);
    collection[COLLECTION_FROZEN_AT] = 1;
    expect(coreCollectionFrozen(collection)).toBe(true);
  });

  it("is unreadable for an account that is not a collection, or one cut short", () => {
    const collection = dumped();
    expect(coreCollectionFrozen(collection.slice(0, 200))).toBeNull();
    const asset = dumped();
    asset[0] = 1;
    expect(coreCollectionFrozen(asset)).toBeNull();
  });

  it("is not frozen when the collection has no plugins at all", () => {
    const bare = dumped().slice(0, 127);
    expect(coreCollectionFrozen(bare)).toBe(false);
  });
});
