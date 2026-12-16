import {
  buildSignedTransaction,
  COLLECTOR_CRYPT_TREE,
  type CompressedCard,
  findCompressedCardAddress,
  findConfigPda,
  findReimburseAuthorityPda,
  findSplitConfigPda,
  findSplitPda,
  getConfirmDeliveryInstructions,
  getSplitHandoverTableAddresses,
  type SplitCard,
  TransactionTooLargeError,
  transactionSize,
} from "@kasor/sdk";
import { type Address, address, type Blockhash, generateKeyPairSigner } from "@solana/kit";
import { PublicKey } from "@solana/web3.js";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { describe, expect, it } from "vitest";
import { sharedAddresses } from "../src/server/packSplit/payPack";

const USDC_MINT = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const MINT = address("5GXuBChccmJww2w4P5L89yfETRrojWjWXgSxqP3dNmMa");
const FOUNDATION = address("eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9");
/** The longest memo the program lets a Quote carry (`MEMO_MAX_LEN`), and a compressed confirmation's (`SHARED_PACKET_MEMO_MAX_LEN`). */
const LONGEST_MEMO = "m".repeat(256);
const LONGEST_COMPRESSED_MEMO = "m".repeat(100);
/** Collector Crypt's Ed25519 verification of a Quote: its 16-byte header, key, signature and 32-byte digest. */
const ED25519_DATA = new Uint8Array(16 + 32 + 64 + 32);
const BLOCKHASH = { blockhash: "11111111111111111111111111111111" as Blockhash, lastValidBlockHeight: 1n };

async function splitTable(withHandover: boolean): Promise<Address[]> {
  const [reimburseAuthority] = await findReimburseAuthorityPda();
  const ata = async (owner: Address) =>
    (await findAssociatedTokenPda({ owner, mint: USDC_MINT, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
  const pk = (a: Address) => new PublicKey(a);
  const shared = sharedAddresses({
    config: pk((await findConfigPda())[0]),
    splitConfig: pk((await findSplitConfigPda())[0]),
    split: pk(MINT),
    escrow: pk(MINT),
    reserve: pk(MINT),
    reimburseAuthority: pk(reimburseAuthority),
    reimbursePool: pk(await ata(reimburseAuthority)),
    ccTreasury: new PublicKey("D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk"),
    usdcMint: pk(USDC_MINT),
  }).map((k) => address(k.toBase58()));
  return withHandover ? [...shared, ...getSplitHandoverTableAddresses(POLICY)] : shared;
}

/** A compressed Card at the tree's last leaf, its six proof nodes all distinct. */
async function widestCompressed(): Promise<CompressedCard> {
  const nonce = 2n ** 20n - 1n;
  const hash = new Uint8Array(32).fill(255);
  return {
    card: await findCompressedCardAddress(COLLECTOR_CRYPT_TREE, nonce),
    tree: COLLECTOR_CRYPT_TREE,
    owner: MINT,
    delegate: MINT,
    collection: null,
    locked: false,
    leaf: {
      root: hash,
      dataHash: hash,
      creatorHash: hash,
      assetDataHash: hash,
      flags: 0,
      nonce,
      index: 2 ** 20 - 1,
    },
    proof: await Promise.all(Array.from({ length: 6 }, async () => (await generateKeyPairSigner()).address)),
  };
}

async function longestConfirmation(card: SplitCard, withHandover: boolean, compressed?: CompressedCard) {
  const server = await generateKeyPairSigner();
  const [reimburseAuthority] = await findReimburseAuthorityPda();
  const instructions = await getConfirmDeliveryInstructions({
    server,
    split: (await findSplitPda({ splitId: 2n ** 64n - 1n }))[0],
    card,
    ...(compressed ? { compressed } : {}),
    collection: address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac"),
    winner: (await generateKeyPairSigner()).address,
    answer: 5,
    quote: {
      args: {
        price: 2n ** 64n - 1n,
        expiresAt: 2n ** 63n - 1n,
        quoteId: 2n ** 64n - 1n,
        destinationOwner: (await generateKeyPairSigner()).address,
        memo: compressed ? LONGEST_COMPRESSED_MEMO : LONGEST_MEMO,
      },
      verification: {
        programAddress: address("Ed25519SigVerify111111111111111111111111111"),
        data: ED25519_DATA,
      },
    },
    deliverySignature: new Uint8Array(64),
    reimbursePool: (
      await findAssociatedTokenPda({
        owner: reimburseAuthority,
        mint: USDC_MINT,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      })
    )[0],
    ccPolicy: POLICY,
    usdcMint: USDC_MINT,
  });
  const table = address("jg9YrwYVak6zGAuNiM5cvZnhgFe4jDpGFUXR3UDa2Mi");
  return buildSignedTransaction({
    feePayer: server,
    instructions,
    blockhash: BLOCKHASH,
    lookupTables: { [table]: await splitTable(withHandover) },
  });
}

describe("the longest confirmation the program accepts fits a packet", () => {
  it("for a pNFT and a Legacy NFT, through the Pack Split table with the handover's addresses", async () => {
    const pnft = transactionSize(
      await longestConfirmation({ standard: "pnft", address: MINT, ruleSet: FOUNDATION }, true),
    );
    const legacy = transactionSize(
      await longestConfirmation({ standard: "legacy", address: MINT, ruleSet: null }, true),
    );
    expect(pnft).toBeLessThanOrEqual(1_232);
    expect(legacy).toBeLessThan(pnft);
    expect({ pnft, legacy }).toMatchInlineSnapshot(`
      {
        "legacy": 1103,
        "pnft": 1173,
      }
    `);
  });

  it("for a compressed Card, with its six proof nodes and a memo at the compressed confirmation's cap", async () => {
    const compressed = await widestCompressed();
    const size = transactionSize(
      await longestConfirmation(
        { standard: "compressed", address: compressed.card, ruleSet: null },
        true,
        compressed,
      ),
    );
    expect(size).toBeLessThanOrEqual(1_232);
    expect(size).toMatchInlineSnapshot(`1129`);
  });

  it("and does not without them: the table must be extended before a pNFT is confirmed", async () => {
    await expect(
      longestConfirmation({ standard: "pnft", address: MINT, ruleSet: FOUNDATION }, false),
    ).rejects.toBeInstanceOf(TransactionTooLargeError);
  });
});
