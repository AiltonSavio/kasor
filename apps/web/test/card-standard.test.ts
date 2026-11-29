import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findCustodyPda } from "@card-margin/sdk";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { describe, expect, it, vi } from "vitest";
import { isMine } from "../src/lib/cardData";
import { fetchOwnedCards } from "../src/lib/cards";
import { CORE_PROGRAM } from "../src/lib/config";
import {
  type CardInfoReaders,
  findPnftHolder,
  type HolderReads,
  RECORD_HEAD_START_MS,
  readCardInfo,
} from "../src/lib/useYours";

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
  const ELSEWHERE = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
  const OTHER_MINT = address("6LPdiMpXWXtMYAqEDypLeszxZHBtmiVZmHGadqLpkpqu");
  const holding = (mint: Address, owner: Address, amount = 1n) => {
    const data = new Uint8Array(165);
    data.set(getAddressEncoder().encode(mint), 0);
    data.set(getAddressEncoder().encode(owner), 32);
    new DataView(data.buffer).setBigUint64(64, amount, true);
    return data;
  };
  const ataOf = async (owner: Address) =>
    (await findAssociatedTokenPda({ owner, mint: MINT.pubkey, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];

  /** Token accounts by address, and a count of every call to the two optional reads. */
  const chain = (accounts: Record<string, Uint8Array>, over: Partial<HolderReads> = {}) => {
    const calls = { tokenAccounts: [] as Address[][], walletAccounts: 0, largestHolding: 0 };
    const reads: HolderReads = {
      tokenAccounts: async (addresses) => {
        calls.tokenAccounts.push(addresses);
        return addresses.map((a) => accounts[a] ?? null);
      },
      walletAccounts: async () => {
        calls.walletAccounts++;
        return [];
      },
      largestHolding: async () => {
        calls.largestHolding++;
        throw new Error("HTTP error (429): Too Many Requests");
      },
      ...over,
    };
    return { reads, calls };
  };

  it("finds it in the asking wallet's own account in one read, and asks nothing else", async () => {
    const { reads, calls } = chain({ [await ataOf(VIEWER)]: holding(MINT.pubkey, VIEWER) });
    expect(await findPnftHolder(MINT.pubkey, VIEWER, reads)).toBe(VIEWER);
    const [custody] = await findCustodyPda({ card: MINT.pubkey });
    expect(calls.tokenAccounts).toEqual([[await ataOf(custody), await ataOf(VIEWER)]]);
    expect(calls.walletAccounts).toBe(0);
    expect(calls.largestHolding).toBe(0);
  });

  it("finds it in its Custody with no wallet asking, and asks nothing else", async () => {
    const [custody] = await findCustodyPda({ card: MINT.pubkey });
    const { reads, calls } = chain({ [await ataOf(custody)]: holding(MINT.pubkey, custody) });
    expect(await findPnftHolder(MINT.pubkey, undefined, reads)).toBe(custody);
    expect(calls.tokenAccounts).toEqual([[await ataOf(custody)]]);
    expect(calls.largestHolding).toBe(0);
  });

  it("finds it in another account of the asking wallet when the associated one is empty", async () => {
    const { reads, calls } = chain({}, { walletAccounts: async () => [holding(MINT.pubkey, VIEWER)] });
    expect(await findPnftHolder(MINT.pubkey, VIEWER, reads)).toBe(VIEWER);
    expect(calls.largestHolding).toBe(0);
  });

  it("leaves the holder unknown, instead of failing the Card, when the largest-holder call is refused", async () => {
    const { reads, calls } = chain({});
    expect(await findPnftHolder(MINT.pubkey, VIEWER, reads)).toBeUndefined();
    expect(calls.largestHolding).toBe(1);
  });

  it("asks for the largest holder when the token is elsewhere, and reads that account", async () => {
    const account = address("Fy7aSuHQqLqqTXnE3DWP9Pq5trq9QP6sDtrMYbi9rDYh");
    const { reads } = chain(
      { [account]: holding(MINT.pubkey, ELSEWHERE) },
      { largestHolding: async () => account },
    );
    expect(await findPnftHolder(MINT.pubkey, VIEWER, reads)).toBe(ELSEWHERE);
  });

  it("passes on a failure to read the derived accounts", async () => {
    const { reads } = chain(
      {},
      {
        tokenAccounts: async () => {
          throw new Error("HTTP error (500)");
        },
      },
    );
    await expect(findPnftHolder(MINT.pubkey, VIEWER, reads)).rejects.toThrow("HTTP error (500)");
  });

  it("does not take an emptied account, or one for another mint, as the holder", async () => {
    const [custody] = await findCustodyPda({ card: MINT.pubkey });
    const { reads } = chain({
      [await ataOf(VIEWER)]: holding(MINT.pubkey, VIEWER, 0n),
      [await ataOf(custody)]: holding(OTHER_MINT, custody),
    });
    expect(await findPnftHolder(MINT.pubkey, VIEWER, reads)).toBeUndefined();
  });

  it("readCardInfo asks for the holder on behalf of the viewer it was given", async () => {
    const asked: (Address | undefined)[] = [];
    const info = await readCardInfo(
      MINT.pubkey,
      readers({
        holder: async (_mint, viewer) => {
          asked.push(viewer);
          return viewer;
        },
      }),
      VIEWER,
    );
    expect(asked).toEqual([VIEWER]);
    expect(info.owner).toBe(VIEWER);
  });
});

describe("whether a Card is the viewer's", () => {
  const VIEWER = "2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5";
  const pnft = (owner: string | undefined) => ({ standard: "pnft" as const, owner });

  it("a pNFT whose owner could not be read is nobody's when no wallet is connected", () => {
    expect(isMine({ loan: undefined, info: pnft(undefined), stashed: false, viewer: undefined })).toBe(false);
  });

  it("a pNFT whose owner could not be read is not the connected wallet's", () => {
    expect(isMine({ loan: undefined, info: pnft(undefined), stashed: false, viewer: VIEWER })).toBe(false);
  });

  it("a pNFT the connected wallet holds is its own", () => {
    expect(isMine({ loan: undefined, info: pnft(VIEWER), stashed: false, viewer: VIEWER })).toBe(true);
  });

  it("a Deposited Card is the Loan's Player's, and nobody's with no wallet", () => {
    const loan = { player: address(VIEWER) };
    expect(isMine({ loan, info: pnft(undefined), stashed: false, viewer: VIEWER })).toBe(true);
    expect(isMine({ loan, info: pnft(undefined), stashed: false, viewer: undefined })).toBe(false);
  });

  it("a Card of a kind we cannot read is the viewer's only by the Reveal kept after the rip", () => {
    const info = { standard: "unsupported" as const, owner: undefined };
    expect(isMine({ loan: undefined, info, stashed: true, viewer: VIEWER })).toBe(true);
    expect(isMine({ loan: undefined, info, stashed: true, viewer: undefined })).toBe(false);
  });
});

// Ticket 54: on the Seeker, requests to arweave.net did not answer (three metadata reads without an answer in 12 s each,
// 2026-11-29), and a Card read again after the borrow came back with no picture. A Card's picture address comes from the
// most dependable source that has one: this browser, then Collector Crypt's record, and Arweave only when neither has it.
describe("the address of a Card's picture", () => {
  const KEPT = "https://dq63y5568o1bp.cloudfront.net/kept";
  const RECORD = "https://dq63y5568o1bp.cloudfront.net/from-the-record";
  const METADATA_IMAGE = "https://arweave.net/from-metadata";
  const core = { account: async () => ({ owner: CORE_PROGRAM, data: coreAsset("Brook") }) };
  const notAsked = async (): Promise<string | undefined> => {
    throw new Error("must not be asked for");
  };

  it("a Core Card's is the one this browser keeps for it, without asking anyone", async () => {
    const info = await readCardInfo(
      HOLDER,
      readers({
        ...core,
        kept: (card) => (card === HOLDER ? KEPT : undefined),
        record: notAsked,
        image: notAsked,
      }),
    );
    expect(info.imageUrl).toBe(KEPT);
  });

  it("a pNFT's is the one this browser keeps for it, without asking anyone", async () => {
    const info = await readCardInfo(
      MINT.pubkey,
      readers({ kept: () => KEPT, record: notAsked, image: notAsked }),
    );
    expect(info.imageUrl).toBe(KEPT);
    expect(info.owner).toBe(HOLDER);
  });

  // Re-review: the cached metadata answer came before the record, and it never expires, so after one give-up a slab fell
  // back to the 1.1 MB arweave.net picture for good.
  it("the record's address comes before a metadata answer this browser cached, and Arweave is not asked", async () => {
    const info = await readCardInfo(
      HOLDER,
      readers({
        ...core,
        kept: () => undefined,
        cached: () => METADATA_IMAGE,
        record: async () => RECORD,
        image: notAsked,
      }),
    );
    expect(info.imageUrl).toBe(RECORD);
  });

  it("a cached metadata answer is used when the record names no picture, without asking Arweave", async () => {
    const info = await readCardInfo(
      HOLDER,
      readers({
        ...core,
        kept: () => undefined,
        cached: (uri) => (uri === "https://x" ? METADATA_IMAGE : undefined),
        record: async () => undefined,
        image: notAsked,
      }),
    );
    expect(info.imageUrl).toBe(METADATA_IMAGE);
  });

  it("a record that answers within its head start is all that is asked: Arweave hears nothing", async () => {
    const asked: string[] = [];
    const record = async (card: string) => {
      asked.push(card);
      return RECORD;
    };
    const image = async () => {
      asked.push("arweave");
      return METADATA_IMAGE;
    };
    const coreInfo = await readCardInfo(HOLDER, readers({ ...core, kept: () => undefined, record, image }));
    expect(coreInfo.imageUrl).toBe(RECORD);
    const pnftInfo = await readCardInfo(MINT.pubkey, readers({ kept: () => undefined, record, image }));
    expect(pnftInfo.imageUrl).toBe(RECORD);
    expect(asked).toEqual([HOLDER, MINT.pubkey]);
  });

  it("a record that is slow gets a head start, then Arweave is asked beside it and the record is still preferred", async () => {
    vi.useFakeTimers();
    try {
      const started: string[] = [];
      let answerRecord: (v: string | undefined) => void = () => undefined;
      const slow = () =>
        readers({
          ...core,
          kept: () => undefined,
          record: () => {
            started.push("record");
            return new Promise((resolve) => {
              answerRecord = resolve;
            });
          },
          image: async () => {
            started.push("metadata");
            return METADATA_IMAGE;
          },
        });
      const preferred = readCardInfo(HOLDER, slow());
      await vi.advanceTimersByTimeAsync(RECORD_HEAD_START_MS - 1);
      expect(started).toEqual(["record"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toEqual(["record", "metadata"]);
      answerRecord(RECORD);
      expect((await preferred).imageUrl).toBe(RECORD);

      const fallback = readCardInfo(HOLDER, slow());
      await vi.advanceTimersByTimeAsync(RECORD_HEAD_START_MS);
      answerRecord(undefined);
      expect((await fallback).imageUrl).toBe(METADATA_IMAGE);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the metadata is read when the record names no picture, and there is none when neither has one", async () => {
    const asked: string[] = [];
    const read = await readCardInfo(
      HOLDER,
      readers({
        ...core,
        kept: () => undefined,
        record: async () => undefined,
        image: async (uri) => {
          asked.push(uri);
          return METADATA_IMAGE;
        },
      }),
    );
    expect(read.imageUrl).toBe(METADATA_IMAGE);
    expect(asked).toEqual(["https://x"]);
    const neither = await readCardInfo(
      HOLDER,
      readers({
        ...core,
        kept: () => undefined,
        record: async () => undefined,
        image: async () => undefined,
      }),
    );
    expect(neither.imageUrl).toBeUndefined();
  });
});
