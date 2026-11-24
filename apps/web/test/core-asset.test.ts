import { address, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { parseCoreAsset } from "../src/lib/coreAsset";

const HOLDER = address("Fy7aSuHQqLqqTXnE3DWP9Pq5trq9QP6sDtrMYbi9rDYh");
const COLLECTION_A = address("Gp3qFBgaqLwVgKdMr9d2oR3pNLQ5YdAkqf8WJw3MqkMG");
const COLLECTION_B = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");

function asset(collection: string, key = 1, authority = 2) {
  const data = new Uint8Array(100);
  data[0] = key;
  data.set(getAddressEncoder().encode(HOLDER), 1);
  data[33] = authority;
  data.set(getAddressEncoder().encode(address(collection)), 34);
  return data;
}

describe("a Card's own collection, read as the Attestor reads it", () => {
  it("reads the holder and the collection, so Cards of two collections give two answers", () => {
    expect(parseCoreAsset(asset(COLLECTION_A))).toEqual({ holder: HOLDER, collection: COLLECTION_A });
    expect(parseCoreAsset(asset(COLLECTION_B))?.collection).toBe(COLLECTION_B);
  });

  it("reads nothing from an account that is not a Core asset with a collection", () => {
    expect(parseCoreAsset(asset(COLLECTION_A, 2))).toBeNull();
    expect(parseCoreAsset(asset(COLLECTION_A, 1, 1))).toBeNull();
    expect(parseCoreAsset(new Uint8Array(10))).toBeNull();
  });
});
