import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COLLECTOR_CRYPT_TREE } from "@kasor/sdk";
import { type Address, address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { type CardInfoReaders, readCardInfo } from "../src/lib/cardInfo";
import { fetchOwnedCards } from "../src/lib/cards";
import { fetchOwnedCompressedCards, readOwnedCompressedCards } from "../src/lib/compressedCards";

const asset = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../../programs/kasor/tests/fixtures/cnft/das_get_asset.json", import.meta.url)),
    "utf8",
  ),
).result;
const HOLDER = address(asset.ownership.owner);
const CARD = address(asset.id);
const page = (...items: unknown[]) => ({ total: items.length, limit: 1000, page: 1, items });
const changed = (over: Record<string, unknown>, ownership: Record<string, unknown> = {}) => ({
  ...asset,
  ...over,
  ownership: { ...asset.ownership, ...ownership },
});

describe("the compressed Cards a wallet holds, from the DAS API", () => {
  it("reads Collector Crypt's compressed Card with its name and metadata address, borrowable when the server lends", () => {
    expect(readOwnedCompressedCards(page(asset), HOLDER, true)).toEqual([
      {
        address: CARD,
        owner: HOLDER,
        name: asset.content.metadata.name,
        uri: asset.content.json_uri,
        standard: "compressed",
        borrowable: true,
      },
    ]);
    expect(readOwnedCompressedCards(page(asset), HOLDER, false)[0]?.borrowable).toBe(false);
  });

  it("shows a listed, frozen or non-transferable Card as not borrowable", () => {
    for (const ownership of [{ delegated: true }, { frozen: true }, { non_transferable: true }]) {
      expect(readOwnedCompressedCards(page(changed({}, ownership)), HOLDER, true)[0]?.borrowable).toBe(false);
    }
  });

  it("leaves out what is not one of Collector Crypt's live compressed Cards held by the wallet", () => {
    const stranger = "2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5";
    for (const other of [
      changed({ interface: "V1_NFT" }),
      changed({ burnt: true }),
      changed({ compression: { ...asset.compression, tree: stranger } }),
      changed({ grouping: [{ group_key: "collection", group_value: stranger }] }),
      changed({}, { owner: stranger }),
    ]) {
      expect(readOwnedCompressedCards(page(other), HOLDER, true)).toEqual([]);
    }
    expect(asset.compression.tree).toBe(COLLECTOR_CRYPT_TREE);
    expect(readOwnedCompressedCards(null, HOLDER, true)).toEqual([]);
  });

  it("reads every page the API has, and asks with the wallet's address", async () => {
    const asked: unknown[] = [];
    const full = { ...page(...Array.from({ length: 1000 }, () => changed({}, { owner: "x" }))), limit: 1000 };
    const cards = await fetchOwnedCompressedCards(HOLDER, true, async (params) => {
      asked.push(params);
      return asked.length === 1 ? full : page(asset);
    });
    expect(cards.map((c) => c.address)).toEqual([CARD]);
    expect(asked).toEqual([
      { ownerAddress: HOLDER, page: 1, limit: 1000 },
      { ownerAddress: HOLDER, page: 2, limit: 1000 },
    ]);
  });
});

describe("Your Cards with compressed Cards", () => {
  it("lists them beside Core and pNFT Cards, asking the server once whether it lends against them", async () => {
    const cards = await fetchOwnedCards(HOLDER, {
      core: async () => [],
      pnft: async () => [],
      compressed: async (_owner: Address, lending: boolean) =>
        readOwnedCompressedCards(page(asset), HOLDER, lending),
      compressedLending: async () => true,
    });
    expect(cards.map((c) => [c.address, c.standard, c.borrowable])).toEqual([[CARD, "compressed", true]]);
  });

  it("still lists the other Cards when the DAS API cannot be asked", async () => {
    const cards = await fetchOwnedCards(HOLDER, {
      core: async () => [
        { address: "CoreOne" as Address, owner: HOLDER, collection: undefined, name: "Core", uri: "u" },
      ],
      pnft: async () => [],
      compressed: async () => {
        throw new Error("DAS 503");
      },
    });
    expect(cards.map((c) => c.standard)).toEqual(["core"]);
  });
});

describe("a compressed Card's screen, read from the DAS API", () => {
  const readers = (over: Partial<CardInfoReaders> = {}): CardInfoReaders => ({
    account: async () => null,
    metadata: async () => null,
    holder: async () => undefined,
    image: async () => "https://img.example/card.png",
    compressedAsset: async (card) => (card === CARD ? asset : null),
    compressedLending: async () => true,
    ...over,
  });

  it("has its name, its picture and its holder, and is borrowable while the server lends and it is unencumbered", async () => {
    const info = await readCardInfo(CARD, readers());
    expect(info).toMatchObject({
      standard: "compressed",
      borrowable: true,
      address: CARD,
      name: asset.content.metadata.name,
      imageUrl: "https://img.example/card.png",
      owner: HOLDER,
    });
    expect((await readCardInfo(CARD, readers({ compressedLending: async () => false }))).borrowable).toBe(
      false,
    );
    const listed = readers({ compressedAsset: async () => changed({}, { delegated: true }) });
    expect((await readCardInfo(CARD, listed)).borrowable).toBe(false);
  });

  it("is read from the DAS API when someone has sent lamports to its address", async () => {
    const funded = readers({
      account: async () => ({ owner: address("11111111111111111111111111111111"), data: new Uint8Array() }),
    });
    expect(await readCardInfo(CARD, funded)).toMatchObject({ standard: "compressed", borrowable: true });
  });

  it("is unsupported when the API knows no such Card, and an error to retry when the API cannot be asked", async () => {
    const stranger = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");
    expect((await readCardInfo(stranger, readers())).standard).toBe("unsupported");
    const down = readers({
      compressedAsset: async () => {
        throw new Error("DAS 503");
      },
    });
    await expect(readCardInfo(CARD, down)).rejects.toThrow("DAS 503");
  });
});
