import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COLLECTOR_CRYPT_PNFT_COLLECTION, FOUNDATION_RULE_SET_ADDRESS } from "@card-margin/sdk";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  chunk,
  fetchOwnedPnfts,
  mintsHeldOnce,
  type PnftReaders,
  readPnftCard,
  readTokenHolding,
} from "../src/lib/pnftCards";

const fixtures = fileURLToPath(
  new URL("../../../programs/card_margin/tests/fixtures/pnft/", import.meta.url),
);
const real = (file: string) => {
  const flat = JSON.parse(readFileSync(`${fixtures}${file}.json`, "utf8")) as {
    pubkey: string;
    data: string;
  };
  return { pubkey: address(flat.pubkey), data: new Uint8Array(Buffer.from(flat.data, "base64")) };
};
const METADATA = real("pnft_metadata.devnet");
const MINT = real("pnft_mint.devnet").pubkey;
const TOKEN = real("pnft_token_account.devnet");
const OWNER = address("Fy7aSuHQqLqqTXnE3DWP9Pq5trq9QP6sDtrMYbi9rDYh");

describe("a Collector Crypt pNFT's Metadata, a real devnet account", () => {
  it("reads the mint, the name without its padding and the URI without its padding", () => {
    const card = readPnftCard(METADATA.data);
    expect(card?.mint).toBe(MINT);
    expect(card?.name).toBe("50");
    expect(card?.uri).toBe("https://arweave.net/qjLmpRWbfQ0T60zAK6fgj5JssWo6btyDp23egufmCpQ");
  });

  it("counts as a Collector Crypt Card, and as borrowable under the Foundation rule set", () => {
    const card = readPnftCard(METADATA.data);
    expect(card?.ruleSet).toBe(FOUNDATION_RULE_SET_ADDRESS);
    expect(card?.supported).toBe(true);
    expect(card?.borrowable).toBe(true);
  });

  it("is not borrowable when its Metadata names another rule set: it is still a Card that can be sold back", () => {
    const data = METADATA.data.slice();
    const at = data.length - 1 - 32;
    const index = findRuleSet(data);
    data.set(getAddressEncoder().encode(address("11111111111111111111111111111112")), index);
    const card = readPnftCard(data);
    expect(at).toBeGreaterThan(0);
    expect(card?.supported).toBe(true);
    expect(card?.borrowable).toBe(false);
  });

  it("is nothing for a pNFT of another collection, an unverified collection, or another kind of token", () => {
    const other = METADATA.data.slice();
    const key = getAddressEncoder().encode(COLLECTOR_CRYPT_PNFT_COLLECTION);
    const at = indexOf(other, key);
    other.set(getAddressEncoder().encode(address("11111111111111111111111111111112")), at);
    expect(readPnftCard(other)).toBeUndefined();

    const unverified = METADATA.data.slice();
    unverified[at - 1] = 0;
    expect(readPnftCard(unverified)).toBeUndefined();

    const notPnft = METADATA.data.slice();
    notPnft[indexOfStandard(notPnft)] = 0;
    expect(readPnftCard(notPnft)).toBeUndefined();

    expect(readPnftCard(new Uint8Array([4, 1, 2]))).toBeUndefined();
  });
});

describe("token accounts", () => {
  it("reads the mint, the owner and the amount of a real pNFT token account", () => {
    const held = readTokenHolding(TOKEN.data);
    expect(held?.mint).toBe(MINT);
    expect(held?.amount).toBe(1n);
  });

  it("keeps only accounts holding exactly one, once per mint", () => {
    const a = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
    const b = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
    expect(
      mintsHeldOnce([
        { mint: a, owner: OWNER, amount: 1n },
        { mint: b, owner: OWNER, amount: 5n },
        { mint: a, owner: OWNER, amount: 1n },
        { mint: MINT, owner: OWNER, amount: 0n },
      ]),
    ).toEqual([a]);
  });

  it("batches of 100", () => {
    expect(
      chunk(
        Array.from({ length: 250 }, (_, i) => i),
        100,
      ).map((c) => c.length),
    ).toEqual([100, 100, 50]);
    expect(chunk([], 100)).toEqual([]);
  });
});

describe("the pNFTs a wallet holds", () => {
  const holdings = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      mint: i === 0 ? MINT : (`${i}`.padStart(32, "A") as Address),
      owner: OWNER,
      amount: 1n,
    }));

  it("reads the Metadata of every token held once, in batches of 100, and keeps the Collector Crypt pNFTs", async () => {
    const batches: number[] = [];
    const readers: PnftReaders = {
      listTokenAccounts: async () => holdings(230),
      readMetadata: async (mints) => {
        batches.push(mints.length);
        return mints.map((m) => (m === MINT ? METADATA.data : null));
      },
    };
    const cards = await fetchOwnedPnfts(OWNER, readers);
    expect(batches).toEqual([100, 100, 30]);
    expect(cards.map((c) => c.address)).toEqual([MINT]);
    expect(cards[0]?.standard).toBe("pnft");
    expect(cards[0]?.name).toBe("50");
    expect(cards[0]?.owner).toBe(OWNER);
  });

  it("asks for no Metadata at all when the wallet holds no token once", async () => {
    let asked = 0;
    const cards = await fetchOwnedPnfts(OWNER, {
      listTokenAccounts: async () => [{ mint: MINT, owner: OWNER, amount: 7n }],
      readMetadata: async () => {
        asked++;
        return [];
      },
    });
    expect(cards).toEqual([]);
    expect(asked).toBe(0);
  });
});

/** The rule-set key's index: the last 32-byte run equal to the Foundation rule set. */
function findRuleSet(data: Uint8Array): number {
  return indexOf(data, getAddressEncoder().encode(FOUNDATION_RULE_SET_ADDRESS));
}

function indexOf(data: Uint8Array, needle: ArrayLike<number>): number {
  outer: for (let i = 0; i <= data.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (data[i + j] !== needle[j]) continue outer;
    return i;
  }
  throw new Error("not found");
}

/** The token standard's byte: the one before the collection's flag and key, found from the collection key's index. */
function indexOfStandard(data: Uint8Array): number {
  const at = indexOf(data, getAddressEncoder().encode(COLLECTOR_CRYPT_PNFT_COLLECTION));
  // layout after the standard: Option<Collection> = tag(1) verified(1) key(32); standard = Some(1) value(1) before it.
  return at - 2 - 1;
}
