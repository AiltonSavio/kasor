import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildExit,
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  DEPOSIT_LEGACY_DISCRIMINATOR,
  decodePnftMetadata,
  type Exit,
  getLoanEncoder,
  getPnftLookupTableAddresses,
  KASOR_PROGRAM_ADDRESS,
  LoanState,
  RECLAIM_LEGACY_DISCRIMINATOR,
  SETTLE_LEGACY_DISCRIMINATOR,
  transactionInstructions,
} from "@kasor/sdk";
import { type Address, address, getAddressEncoder, type Instruction } from "@solana/kit";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { plainAttestMessage } from "../src/lib/attestMessages";
import { fetchLegacyLending, parseCapabilities } from "../src/lib/capabilities";
import { isMine } from "../src/lib/cardData";
import { type CardInfoReaders, readCardInfo } from "../src/lib/cardInfo";
import { fetchOwnedCards } from "../src/lib/cards";
import { USDC_MINT } from "../src/lib/config";
import { exitToSign, MEMO_TOO_LONG } from "../src/lib/exitChain";
import { playerSettle } from "../src/lib/exits";
import { decodeLoanAccount } from "../src/lib/loans";
import { parseLookupTable } from "../src/lib/lookupTable";
import { fetchOwnedPnfts, type PnftReaders, readLegacyCard, readPnftCard } from "../src/lib/pnftCards";
import { depositInstructions } from "../src/lib/standardTx";
import { TransactionTooLarge } from "../src/lib/txs";
import { memoryExitChain } from "./helpers/exit-accounts";

const hoisted = vi.hoisted(() => ({ loan: undefined as unknown }));

vi.mock("../src/lib/chain", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/chain")>()),
  rpc: {
    getLatestBlockhash: () => ({
      send: async () => ({
        value: { blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw", lastValidBlockHeight: 1n },
      }),
    }),
    getAccountInfo: (asked: string) => ({
      send: async () => {
        const { rpcAccount } = await import("./helpers/exit-accounts");
        return { value: await rpcAccount(asked, { loan: hoisted.loan as never, metadata: null }) };
      },
    }),
  },
}));

const fixtures = fileURLToPath(new URL("../../../programs/kasor/tests/fixtures/legacy/", import.meta.url));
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
const METADATA = real("legacy_metadata.mainnet");
const MINT = decodePnftMetadata(METADATA.data)?.mint as Address;
const PNFT_METADATA = readFileSync(
  new URL("../../../programs/kasor/tests/fixtures/pnft/pnft_metadata.devnet.json", import.meta.url),
  "utf8",
);
const PNFT_DATA = new Uint8Array(Buffer.from(JSON.parse(PNFT_METADATA).data as string, "base64"));
const HOLDER = address("Fy7aSuHQqLqqTXnE3DWP9Pq5trq9QP6sDtrMYbi9rDYh");
const PLAYER = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
const _POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const RENT = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

function withOtherCollection(data: Uint8Array): Uint8Array {
  const copy = data.slice();
  const key = getAddressEncoder().encode(COLLECTOR_CRYPT_PNFT_COLLECTION);
  for (let i = 0; i <= copy.length - 32; i++) {
    if (key.every((b, j) => copy[i + j] === b)) {
      copy.set(getAddressEncoder().encode(address("11111111111111111111111111111112")), i);
      return copy;
    }
  }
  throw new Error("collection not in Metadata");
}

describe("a real mainnet legacy Card's Metadata", () => {
  it("is a legacy Card: its name and URI without padding, and not a pNFT", () => {
    const card = readLegacyCard(METADATA.data);
    expect(card?.mint).toBe(MINT);
    expect(card?.name).toBe("2020 #192 FULL ART/SONIA POKEMON");
    expect(card?.uri).toMatch(/^https:\/\/arweave\.net\//);
    expect(readPnftCard(METADATA.data)).toBeUndefined();
  });

  it("is not a legacy Card when it is a pNFT, of another collection, or not Metadata", () => {
    expect(readLegacyCard(PNFT_DATA)).toBeUndefined();
    expect(readLegacyCard(withOtherCollection(METADATA.data))).toBeUndefined();
    expect(readLegacyCard(new Uint8Array(10))).toBeUndefined();
  });
});

describe("the capability a client reads", () => {
  it("defaults to no for a server that says nothing, or anything but a clear yes", () => {
    expect(parseCapabilities({ email: true, borrowing: true }).legacy).toBe(false);
    expect(parseCapabilities({ legacy: "yes" }).legacy).toBe(false);
    expect(parseCapabilities(null).legacy).toBe(false);
    expect(parseCapabilities({ legacy: true }).legacy).toBe(true);
  });

  it("asks once for callers at the same moment, and a server that cannot be asked reads as no", async () => {
    const answer = vi.fn(async () => new Response(JSON.stringify({ legacy: true }), { status: 200 }));
    const fetchFn = answer as unknown as typeof fetch;
    expect(await Promise.all([fetchLegacyLending(fetchFn), fetchLegacyLending(fetchFn)])).toEqual([
      true,
      true,
    ]);
    expect(answer).toHaveBeenCalledTimes(1);
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await fetchLegacyLending(down)).toBe(false);
    expect(
      await fetchLegacyLending((async () => new Response("", { status: 503 })) as unknown as typeof fetch),
    ).toBe(false);
  });
});

describe("a legacy Card read from its mint", () => {
  const readers = (over: Partial<CardInfoReaders> = {}): CardInfoReaders => ({
    account: async (a) => (a === MINT ? { owner: TOKEN_PROGRAM, data: new Uint8Array(82) } : null),
    metadata: async () => METADATA.data,
    holder: async () => HOLDER,
    image: async () => "https://img.example/card.png",
    ...over,
  });

  it("has the standard legacy, its name, image and holder, and is not borrowable with lending off", async () => {
    const info = await readCardInfo(MINT, readers());
    expect(info).toMatchObject({
      standard: "legacy",
      borrowable: false,
      name: "2020 #192 FULL ART/SONIA POKEMON",
      imageUrl: "https://img.example/card.png",
      owner: HOLDER,
    });
    expect(info.ruleSet).toBeUndefined();
  });

  it("is borrowable once the server says legacy lending is open, and not when that cannot be read", async () => {
    expect((await readCardInfo(MINT, readers({ legacyLending: async () => true }))).borrowable).toBe(true);
    expect((await readCardInfo(MINT, readers({ legacyLending: async () => false }))).borrowable).toBe(false);
    const failing = readers({
      legacyLending: async () => {
        throw new Error("down");
      },
    });
    expect((await readCardInfo(MINT, failing)).borrowable).toBe(false);
  });

  it("is the viewer's when they hold it, which an unsupported Card never is", async () => {
    const info = await readCardInfo(MINT, readers());
    expect(isMine({ loan: undefined, info, stashed: false, viewer: HOLDER })).toBe(true);
  });

  it("is unsupported when it is of another collection", async () => {
    const info = await readCardInfo(
      MINT,
      readers({ metadata: async () => withOtherCollection(METADATA.data) }),
    );
    expect(info.standard).toBe("unsupported");
  });
});

describe("the Cards a wallet holds", () => {
  const pnftReaders = (metadata: Uint8Array): PnftReaders => ({
    listTokenAccounts: async () => [{ mint: MINT, owner: HOLDER, amount: 1n }],
    readMetadata: async () => [metadata],
  });

  it("lists a legacy Card as not borrowable by default and as borrowable when legacy lending is on", async () => {
    const off = await fetchOwnedPnfts(HOLDER, pnftReaders(METADATA.data));
    expect(off.map((c) => [c.address, c.standard, c.borrowable])).toEqual([[MINT, "legacy", false]]);
    const on = await fetchOwnedPnfts(HOLDER, pnftReaders(METADATA.data), true);
    expect(on.map((c) => [c.standard, c.borrowable])).toEqual([["legacy", true]]);
  });

  it("leaves a token of another collection out", async () => {
    expect(await fetchOwnedPnfts(HOLDER, pnftReaders(withOtherCollection(METADATA.data)), true)).toEqual([]);
  });

  it("asks the Attestor's capability once and passes it to the reader of Token Metadata Cards", async () => {
    const seen: boolean[] = [];
    await fetchOwnedCards(HOLDER, {
      core: async () => [],
      pnft: async (_owner, lending) => {
        seen.push(lending);
        return [];
      },
      legacyLending: async () => true,
    });
    await fetchOwnedCards(HOLDER, {
      core: async () => [],
      pnft: async (_o, lending) => {
        seen.push(lending);
        return [];
      },
    });
    expect(seen).toEqual([true, false]);
  });
});

describe("a legacy Loan", () => {
  const encode = (standard: number) =>
    new Uint8Array(
      getLoanEncoder().encode({
        version: 1,
        bump: 254,
        custodyBump: 253,
        state: LoanState.Drawn,
        standard,
        loanNumber: 7n,
        pool: PLAYER,
        player: PLAYER,
        card: MINT,
        principal: 30_000_000n,
        fee: 300_000n,
        floor: 51_000_000n,
        windowEnd: 1_797_944_794n,
        deadline: 1_795_353_703n,
        depositedAt: 1_795_352_000n,
        drawnAt: 1_795_352_803n,
        recoveryAt: 1_797_941_194n,
      }),
    );

  it("is standard 2; 3 is a compressed Card, and any other byte is still one the app cannot handle", () => {
    expect(decodeLoanAccount(MINT, encode(2)).standard).toBe("legacy");
    expect(decodeLoanAccount(MINT, encode(3)).standard).toBe("compressed");
    expect(decodeLoanAccount(MINT, encode(4)).standard).toBe("unsupported");
  });
});

const loan = (state: "deposited" | "drawn") => ({
  address: address("HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv"),
  state,
  standard: "legacy" as const,
  card: MINT,
  player: PLAYER,
  loanNumber: 7n,
  principal: 30_000_000n,
  fee: 300_000n,
  floor: 0n,
  windowEnd: 0n,
  deadline: 0n,
  depositedAt: 0n,
  drawnAt: 0n,
  recoveryAt: 0n,
});
const QUOTE = {
  price: "51000000",
  expiresAt: 1795364000,
  quoteId: "5",
  destinationOwner: RENT,
  memo: "m",
  treasury: RENT,
  quoteMarker: RENT,
  rentVault: RENT,
  ed25519Instruction: {
    programId: "Ed25519SigVerify111111111111111111111111111",
    data: Buffer.alloc(112).toString("base64"),
  },
};
let TABLES: Record<Address, Address[]>;
beforeAll(async () => {
  const cc = JSON.parse(
    readFileSync(
      new URL("../../../programs/kasor/tests/fixtures/pnft/cc_lookup_table.devnet.json", import.meta.url),
      "utf8",
    ),
  ).data as string;
  TABLES = {
    [address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs")]: await getPnftLookupTableAddresses({
      collectorCryptEntries: parseLookupTable(new Uint8Array(Buffer.from(cc, "base64"))),
      usdcMint: USDC_MINT,
      rentVault: RENT,
    }),
  };
});
const programCalls = (instructions: Instruction[]) =>
  instructions
    .filter((i) => i.programAddress === KASOR_PROGRAM_ADDRESS)
    .map((i) => Array.from((i.data ?? []).slice(0, 8)));

describe("the transactions of a legacy Loan, built from the SDK (none of them reads the capability)", () => {
  it("Deposit uses deposit_legacy", async () => {
    const ix = await depositInstructions({ standard: "legacy", player: PLAYER, card: MINT, ruleSet: null });
    expect(programCalls(ix)).toEqual([Array.from(DEPOSIT_LEGACY_DISCRIMINATOR)]);
  });

  it("Repay and Take back use reclaim_legacy, and Give up settle_legacy with her USDC account created first", async () => {
    const calls = async (exit: Exit, state: "drawn" | "deposited") => {
      const built = await buildExit(
        memoryExitChain({ loan: loan(state), metadata: METADATA.data }, TABLES),
        exit,
      );
      if (!built.ok) throw new Error(built.reason);
      return programCalls(transactionInstructions(built.transaction, TABLES));
    };
    const seen = { card: MINT, loanNumber: loan("drawn").loanNumber, by: PLAYER };
    for (const state of ["drawn", "deposited"] as const)
      expect(await calls({ kind: "reclaim", ...seen }, state)).toEqual([
        Array.from(RECLAIM_LEGACY_DISCRIMINATOR),
      ]);
    expect(await calls({ kind: "settle", quote: QUOTE as never, ...seen }, "drawn")).toEqual([
      Array.from(SETTLE_LEGACY_DISCRIMINATOR),
    ]);
  });

  it("Give up needs the policy's Rent destination, and says so in the Player's words", async () => {
    const built = await buildExit(
      memoryExitChain({ loan: loan("drawn"), metadata: METADATA.data, policy: null }, TABLES),
      { kind: "settle", quote: QUOTE as never, card: MINT, loanNumber: loan("drawn").loanNumber, by: PLAYER },
    );
    expect(() => exitToSign(built)).toThrow(/Collector Crypt/);
  });

  it("Give up stops before anything is signed when the price offer's note is over 100 bytes", async () => {
    hoisted.loan = loan("drawn");
    const shown = { memo: "x".repeat(101), price: "51000000" } as never;
    const signTransaction = vi.fn(async (b: Uint8Array) => b);
    await expect(
      playerSettle({ name: "W", address: PLAYER, signTransaction } as never, loan("drawn"), shown),
    ).rejects.toThrow(MEMO_TOO_LONG);
    expect(signTransaction).not.toHaveBeenCalled();
  });
});

describe("a legacy exit's transaction", () => {
  const seen = () => ({ card: MINT, loanNumber: loan("deposited").loanNumber, by: PLAYER });
  const world = () => ({ loan: loan("deposited"), metadata: METADATA.data });

  it("is built without a table when ours cannot be loaded and it fits, so an unreachable table never stops a Take back", async () => {
    const built = await buildExit(memoryExitChain(world(), null), { kind: "reclaim", ...seen() });
    expect(exitToSign(built).length).toBeLessThan(1_232);
    expect(built.ok && built.notes.lookupTable.state).toBe("unloadable");
  });

  it("fails plainly when it does not fit", async () => {
    const huge = [{ programAddress: KASOR_PROGRAM_ADDRESS, data: new Uint8Array(1_300) }] as Instruction[];
    const built = await buildExit(memoryExitChain(world(), TABLES), {
      kind: "reclaim",
      ...seen(),
      first: { instructions: huge },
    });
    expect(() => exitToSign(built)).toThrow(TransactionTooLarge);
  });
});

describe("what a Player reads when legacy lending is not open", () => {
  it("says it is not open yet, and that Keep and Sell still work before the Deposit", () => {
    const failure = { ok: false, kind: "refused", reason: "legacy-not-enabled", message: "x" } as const;
    expect(plainAttestMessage(failure, "beforeDeposit")).toBe(
      "Borrowing against this kind of Card is not open yet. Keep and Sell still work.",
    );
    expect(plainAttestMessage(failure)).toBe("Borrowing against this kind of Card is not open yet.");
  });
});
