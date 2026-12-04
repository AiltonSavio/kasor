import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  address,
  generateKeyPairSigner,
  getAddressEncoder,
  getBase64Encoder,
  type Instruction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  FOUNDATION_RULE_SET_ADDRESS,
  findPnftTokenAddress,
  findTokenRecordAddress,
  getConfirmDeliveryInstructionDataDecoder,
  getConfirmDeliveryInstructions,
  getConfirmDeliveryLegacyInstructionDataDecoder,
  getConfirmDeliveryPnftInstructionDataDecoder,
  getReleaseLateInstructions,
  KASOR_PROGRAM_ADDRESS,
  SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT,
  type SplitCard,
  splitCardOf,
} from "../src";

const fixtures = fileURLToPath(new URL("../../../programs/kasor/tests/fixtures/", import.meta.url));
const account = (file: string) => {
  const json = JSON.parse(readFileSync(`${fixtures}${file}.json`, "utf8")) as {
    pubkey: string;
    data: string;
  };
  return { key: address(json.pubkey), data: new Uint8Array(getBase64Encoder().encode(json.data)) };
};
const pnftMint = account("pnft/pnft_mint.devnet").key;
const pnftMetadata = account("pnft/pnft_metadata.devnet").data;
const legacyMint = account("legacy/legacy_mint.mainnet").key;
const legacyMetadata = account("legacy/legacy_metadata.mainnet").data;

const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SPLIT = address("8xYnMSt4URxAvKjbsUY37ovcYQBjGPyXxCgSA7pRJQsN");
const WINNER = address("Ben1111111111111111111111111111111111111111");
const ANY = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");

describe("which instruction moves a split's Card", () => {
  it("reads a Core asset by its owner, and a mint by its Metadata's token standard", () => {
    const asset = address("G4ZGEWM4VQHczEQ6Ce3QMVvvUW6maED16nLjCct4E5vD");
    expect(splitCardOf(asset, { owner: CORE })).toEqual({ standard: "core", address: asset, ruleSet: null });
    expect(splitCardOf(pnftMint, { owner: TOKEN, metadata: pnftMetadata })).toEqual({
      standard: "pnft",
      address: pnftMint,
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
    });
    expect(splitCardOf(legacyMint, { owner: TOKEN, metadata: legacyMetadata })).toEqual({
      standard: "legacy",
      address: legacyMint,
      ruleSet: null,
    });
  });

  it("names none for a mint without Metadata, Metadata of another mint, or an account no split instruction moves", () => {
    expect(splitCardOf(pnftMint, { owner: TOKEN })).toBeUndefined();
    expect(splitCardOf(legacyMint, { owner: TOKEN, metadata: pnftMetadata })).toBeUndefined();
    expect(splitCardOf(pnftMint, { owner: "11111111111111111111111111111111" })).toBeUndefined();
  });

  it("names none for a Legacy NFT outside Collector Crypt's collection", () => {
    const collection = getAddressEncoder().encode(COLLECTOR_CRYPT_PNFT_COLLECTION);
    const other = legacyMetadata.slice();
    const at = other.findIndex((_, i) => collection.every((b, j) => other[i + j] === b));
    expect(at).toBeGreaterThan(0);
    other.set(getAddressEncoder().encode(ANY), at);
    expect(splitCardOf(legacyMint, { owner: TOKEN, metadata: other })).toBeUndefined();
  });
});

describe("the server's confirmation", () => {
  const quote = (verification: Instruction) => ({
    args: { price: 35_700_000n, expiresAt: 1n, quoteId: 41n, destinationOwner: ANY, memo: "m" },
    verification,
  });
  const verification: Instruction = {
    programAddress: address("Ed25519SigVerify111111111111111111111111111"),
  };

  async function confirm(card: SplitCard, withQuote: boolean) {
    return getConfirmDeliveryInstructions({
      server: await generateKeyPairSigner(),
      split: SPLIT,
      card,
      collection: ANY,
      winner: WINNER,
      answer: 1,
      ...(withQuote ? { quote: quote(verification) } : {}),
      deliverySignature: new Uint8Array(64),
      reimbursePool: ANY,
      ccPolicy: ANY,
      usdcMint: ANY,
    });
  }

  it("budgets each standard and names the Quote's verification by its place in the transaction", async () => {
    const cases = [
      {
        card: { standard: "core", address: ANY, ruleSet: null },
        decode: getConfirmDeliveryInstructionDataDecoder,
      },
      {
        card: { standard: "pnft", address: pnftMint, ruleSet: FOUNDATION_RULE_SET_ADDRESS },
        decode: getConfirmDeliveryPnftInstructionDataDecoder,
      },
      {
        card: { standard: "legacy", address: legacyMint, ruleSet: null },
        decode: getConfirmDeliveryLegacyInstructionDataDecoder,
      },
    ] as const;
    for (const { card, decode } of cases) {
      const ixs = await confirm(card, true);
      expect(ixs.map((ix) => ix.programAddress)).toEqual([
        "ComputeBudget111111111111111111111111111111",
        verification.programAddress,
        KASOR_PROGRAM_ADDRESS,
      ]);
      const budget = ixs[0].data ?? new Uint8Array();
      expect(new DataView(budget.buffer, budget.byteOffset).getUint32(1, true)).toBe(
        SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT[card.standard],
      );
      const data = decode().decode(ixs[2].data ?? new Uint8Array());
      expect(data.ed25519IxIndex, card.standard).toBe(1);
      expect(data.answer).toBe(1);
      const plain = decode().decode((await confirm(card, false))[1].data ?? new Uint8Array());
      expect(plain.quote.__option).toBe("None");
    }
  });

  it("moves a pNFT from the split's own token account and TokenRecord to the winner's", async () => {
    const [, , ix] = await confirm(
      { standard: "pnft", address: pnftMint, ruleSet: FOUNDATION_RULE_SET_ADDRESS },
      true,
    );
    const keys = (ix.accounts ?? []).map((a) => a.address);
    const splitToken = await findPnftTokenAddress(SPLIT, pnftMint);
    const winnerToken = await findPnftTokenAddress(WINNER, pnftMint);
    expect(keys).toEqual(
      expect.arrayContaining([
        splitToken,
        await findTokenRecordAddress(pnftMint, splitToken),
        winnerToken,
        await findTokenRecordAddress(pnftMint, winnerToken),
        FOUNDATION_RULE_SET_ADDRESS,
      ]),
    );
  });

  it("sends a late Card to the Treasury through its standard's release", async () => {
    const payer = await generateKeyPairSigner();
    const treasury = address("D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk");
    for (const card of [
      { standard: "core", address: ANY, ruleSet: null },
      { standard: "pnft", address: pnftMint, ruleSet: FOUNDATION_RULE_SET_ADDRESS },
      { standard: "legacy", address: legacyMint, ruleSet: null },
    ] as const) {
      const [, release] = await getReleaseLateInstructions({
        payer,
        split: SPLIT,
        card,
        collection: ANY,
        treasury,
      });
      const keys = (release.accounts ?? []).map((a) => a.address);
      expect(keys).toContain(treasury);
      if (card.standard !== "core")
        expect(keys).toContain(await findPnftTokenAddress(treasury, card.address));
    }
  });
});
