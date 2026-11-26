import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findCustodyPda } from "@card-margin/sdk";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { describe, expect, it } from "vitest";
import { fetchOwnedCards } from "../src/lib/cards";
import { CORE_PROGRAM } from "../src/lib/config";
import { type CardInfoReaders, findPnftHolder, readCardInfo } from "../src/lib/useYours";

const fixtures = fileURLToPath(
  new URL("../../../programs/card_margin/tests/fixtures/pnft/", import.meta.url),
);
const real = (file: string) => {
  const flat = JSON.parse(readFileSync(`${fixtures}${file}.json`, "utf8")) as {
    pubkey: string;
    owner: string;
    data: string;
  };
  return {
    pubkey: address(flat.pubkey),
    owner: address(flat.owner),
    data: new Uint8Array(Buffer.from(flat.data, "base64")),
  };
};
const MINT = real("pnft_mint.devnet");
const METADATA = real("pnft_metadata.devnet");
const HOLDER = address("Fy7aSuHQqLqqTXnE3DWP9Pq5trq9QP6sDtrMYbi9rDYh");

const readers = (over: Partial<CardInfoReaders> = {}): CardInfoReaders => ({
  account: async (a) => (a === MINT.pubkey ? { owner: MINT.owner, data: MINT.data } : null),
  metadata: async () => METADATA.data,
  holder: async () => HOLDER,
  image: async () => "https://img.example/card.png",
  ...over,
});

describe("a Card's standard, from the account the address names", () => {
  it("a Collector Crypt pNFT has its name, its image, its holder, and is borrowable", async () => {
    const info = await readCardInfo(MINT.pubkey, readers());
    expect(info.standard).toBe("pnft");
    expect(info.borrowable).toBe(true);
    expect(info.name).toBe("50");
    expect(info.imageUrl).toBe("https://img.example/card.png");
    expect(info.owner).toBe(HOLDER);
  });

  it("a pNFT whose Metadata names another rule set can be held but not borrowed against", async () => {
    const data = METADATA.data.slice();
    const idx = findKey(data, "eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9");
    data.set(new Uint8Array(32).fill(7), idx);
    const info = await readCardInfo(MINT.pubkey, readers({ metadata: async () => data }));
    expect(info.standard).toBe("pnft");
    expect(info.borrowable).toBe(false);
  });

  it("a Core asset is borrowable, and any other account is unsupported", async () => {
    const core = await readCardInfo(
      HOLDER,
      readers({ account: async () => ({ owner: CORE_PROGRAM, data: coreAsset("Brook") }) }),
    );
    expect(core.standard).toBe("core");
    expect(core.borrowable).toBe(true);
    const other = await readCardInfo(
      HOLDER,
      readers({
        account: async () => ({
          owner: address("11111111111111111111111111111111"),
          data: new Uint8Array(10),
        }),
      }),
    );
    expect(other.standard).toBe("unsupported");
    expect(other.borrowable).toBe(false);
  });

  it("a token that is not a Collector Crypt pNFT is unsupported", async () => {
    const info = await readCardInfo(MINT.pubkey, readers({ metadata: async () => null }));
    expect(info.standard).toBe("unsupported");
    expect(info.borrowable).toBe(false);
  });
});

describe("the Cards a wallet holds", () => {
  it("lists Core assets and pNFTs together", async () => {
    const cards = await fetchOwnedCards(HOLDER, {
      core: async () => [
        { address: "CoreOne" as Address, owner: HOLDER, collection: undefined, name: "Core Card", uri: "u1" },
      ],
      pnft: async () => [
        {
          address: MINT.pubkey,
          owner: HOLDER,
          name: "pNFT Card",
          uri: "u2",
          standard: "pnft",
          borrowable: true,
        },
      ],
    });
    expect(cards.map((c) => [c.name, c.standard, c.borrowable])).toEqual([
      ["Core Card", "core", true],
      ["pNFT Card", "pnft", true],
    ]);
  });
});

function findKey(data: Uint8Array, base58Key: string): number {
  const bytes = new Uint8Array(32);
  let n = 0n;
  for (const ch of base58Key)
    n = n * 58n + BigInt("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(ch));
  for (let i = 31; i >= 0; i--) {
    bytes[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  for (let i = 0; i <= data.length - 32; i++) if (bytes.every((b, j) => data[i + j] === b)) return i;
  throw new Error("key not in data");
}

/** A minimal Core asset account: key 1, owner, update authority = collection, then name and URI. */
function coreAsset(name: string): Uint8Array {
  const text = new TextEncoder();
  const nameBytes = text.encode(name);
  const uriBytes = text.encode("https://x");
  const data = new Uint8Array(34 + 32 + 4 + nameBytes.length + 4 + uriBytes.length);
  data[0] = 1;
  data[33] = 2;
  const view = new DataView(data.buffer);
  let at = 66;
  view.setUint32(at, nameBytes.length, true);
  data.set(nameBytes, at + 4);
  at += 4 + nameBytes.length;
  view.setUint32(at, uriBytes.length, true);
  data.set(uriBytes, at + 4);
  return data;
}

describe("who holds a pNFT, without the call public devnet refuses", () => {
  const VIEWER = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");
  const holding = (mint: Address, owner: Address, amount = 1n) => {
    const data = new Uint8Array(165);
    data.set(getAddressEncoder().encode(mint), 0);
    data.set(getAddressEncoder().encode(owner), 32);
    new DataView(data.buffer).setBigUint64(64, amount, true);
    return data;
  };
  const ataOf = async (owner: Address) =>
    (await findAssociatedTokenPda({ owner, mint: MINT.pubkey, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
  const refused = async (): Promise<Address | undefined> => {
    throw new Error("HTTP error (429): Too Many Requests");
  };

  it("finds it in the asking wallet's own account and never asks for the largest holder", async () => {
    const ata = await ataOf(VIEWER);
    const owner = await findPnftHolder(MINT.pubkey, VIEWER, {
      tokenAccount: async (a) => (a === ata ? holding(MINT.pubkey, VIEWER) : null),
      largestHolding: refused,
    });
    expect(owner).toBe(VIEWER);
  });

  it("finds it in its Custody with no wallet asking", async () => {
    const [custody] = await findCustodyPda({ card: MINT.pubkey });
    const ata = await ataOf(custody);
    const owner = await findPnftHolder(MINT.pubkey, undefined, {
      tokenAccount: async (a) => (a === ata ? holding(MINT.pubkey, custody) : null),
      largestHolding: refused,
    });
    expect(owner).toBe(custody);
  });

  it("leaves the holder unknown, instead of failing the Card, when the largest-holder call is refused", async () => {
    const owner = await findPnftHolder(MINT.pubkey, VIEWER, {
      tokenAccount: async () => null,
      largestHolding: refused,
    });
    expect(owner).toBeUndefined();
  });

  it("asks for the largest holder when the token is elsewhere, and reads that account", async () => {
    const elsewhere = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
    const account = address("Fy7aSuHQqLqqTXnE3DWP9Pq5trq9QP6sDtrMYbi9rDYh");
    const owner = await findPnftHolder(MINT.pubkey, VIEWER, {
      tokenAccount: async (a) => (a === account ? holding(MINT.pubkey, elsewhere) : null),
      largestHolding: async () => account,
    });
    expect(owner).toBe(elsewhere);
  });

  it("does not take an emptied account as the holder", async () => {
    const ata = await ataOf(VIEWER);
    const owner = await findPnftHolder(MINT.pubkey, VIEWER, {
      tokenAccount: async (a) => (a === ata ? holding(MINT.pubkey, VIEWER, 0n) : null),
      largestHolding: refused,
    });
    expect(owner).toBeUndefined();
  });
});
