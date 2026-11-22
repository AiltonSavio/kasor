import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { parseBulkAvailable, parseCardImage, parseCoreAsset, selectHeld } from "../src/lib/cards";
import { COLLECTION } from "../src/lib/config";
import metadata from "./fixtures/cc-metadata-brook.json";
import account from "./fixtures/core-asset-account.json";

const data = Uint8Array.from(Buffer.from(account.result.value.data[0], "base64"));

describe("parseCoreAsset (a real devnet Card, account 9QDAc9bM...)", () => {
  const asset = parseCoreAsset(address("9QDAc9bM9n2BuPgTakaE9yTXQZ1Tmkicnfck2MsxUEWu"), data);
  it("reads the owner, collection, name and metadata URI", () => {
    expect(asset?.owner).toBe("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
    expect(asset?.collection).toBe(COLLECTION);
    expect(asset?.name).toBe("2023 #011 Brook PSA 10 One Piece");
    expect(asset?.uri).toBe("https://arweave.net/SJJt2MNacg5F550t1R3lnF724S21kbfn1RNNVgn9iDY");
  });
  it("is undefined for an account that is not a Core asset", () => {
    expect(
      parseCoreAsset(address("9QDAc9bM9n2BuPgTakaE9yTXQZ1Tmkicnfck2MsxUEWu"), new Uint8Array([2, 0, 0])),
    ).toBeUndefined();
  });
});

describe("parseCardImage", () => {
  it("reads the image from the metadata JSON", () => {
    expect(parseCardImage(metadata)).toBe("https://nft-dev.collectorcrypt.com/front/2026102922C5541104");
    expect(parseCardImage({})).toBeUndefined();
    expect(parseCardImage(null)).toBeUndefined();
  });
});

describe("parseBulkAvailable (real response)", () => {
  it("maps each Card to its Buyback Price or to unavailable", () => {
    const map = parseBulkAvailable(200, {
      results: [
        {
          nftAddress: "9QDAc9bM9n2BuPgTakaE9yTXQZ1Tmkicnfck2MsxUEWu",
          available: true,
          amount: 31450000,
          buybackExpiresAt: "2026-12-22T13:57:38.684Z",
        },
        { nftAddress: "x", available: false },
        { nftAddress: "y", error: "could not check" },
      ],
    });
    expect(map.get("9QDAc9bM9n2BuPgTakaE9yTXQZ1Tmkicnfck2MsxUEWu")).toEqual({
      available: true,
      price: 31_450_000n,
      expiresAt: new Date("2026-12-22T13:57:38.684Z"),
    });
    expect(map.get("x")).toEqual({ available: false });
    expect(map.has("y")).toBe(false);
  });
});

describe("selectHeld: what survives a reload after a rip", () => {
  const mk = (a: string) => ({
    address: address(a),
    owner: address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow"),
    collection: COLLECTION,
    name: a,
    uri: "",
  });
  const brook = mk("9QDAc9bM9n2BuPgTakaE9yTXQZ1Tmkicnfck2MsxUEWu");
  const luffy = mk("BVnVDpUFhLwVs5EWG6pqi8ZbLzkDy4XeEHNsGFPRpJi8");
  const old = mk("8GwWW72jSgnbsDLiNZceuWPDzP4Na5yQxccfXqXmE9Ry");
  const buybacks = new Map([
    [brook.address, { available: true as const, price: 31_450_000n, expiresAt: undefined }],
    [luffy.address, { available: true as const, price: 34_000_000n, expiresAt: undefined }],
    [old.address, { available: false as const }],
  ]);
  it("keeps Cards with a buyback and no Loan", () => {
    expect(selectHeld([brook, luffy], new Set(), buybacks).map((h) => h.asset.address)).toEqual([
      brook.address,
      luffy.address,
    ]);
  });
  it("drops a Card whose buyback is gone and a Card that has a Loan", () => {
    expect(
      selectHeld([brook, luffy, old], new Set([luffy.address]), buybacks).map((h) => h.asset.address),
    ).toEqual([brook.address]);
  });
});
