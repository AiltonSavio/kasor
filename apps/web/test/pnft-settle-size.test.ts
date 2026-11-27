import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type CollectorCryptSettleQuote,
  FOUNDATION_RULE_SET_ADDRESS,
  getPnftLookupTableAddresses,
  PACKET_LIMIT,
  PNFT_SETTLE_MEMO_MAX_LEN,
} from "@card-margin/sdk";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { describe, expect, it } from "vitest";
import { USDC_MINT } from "../src/lib/config";
import type { OpenLoan } from "../src/lib/loans";
import { parseLookupTable } from "../src/lib/lookupTable";
import { settleInstructions } from "../src/lib/standardTx";
import { assertFits } from "../src/lib/txs";

const fixtures = fileURLToPath(
  new URL("../../../programs/card_margin/tests/fixtures/pnft/", import.meta.url),
);
const flat = (file: string) =>
  JSON.parse(readFileSync(`${fixtures}${file}.json`, "utf8")) as { pubkey: string; data: string };

const PLAYER = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const MINT = address(flat("pnft_mint.devnet").pubkey);
const RENT_VAULT = address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk");
const LIMIT = 1_232;

const loan: OpenLoan = {
  address: address("HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv"),
  state: "drawn",
  standard: "pnft",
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
};

/** The Player's own pNFT Settle as the app sends it: the USDC account created, the Player as caller and payer, our own table. */
async function size(memo: string): Promise<number> {
  const entries = await getPnftLookupTableAddresses({
    collectorCryptEntries: parseLookupTable(Buffer.from(flat("cc_lookup_table.devnet").data, "base64")),
    usdcMint: USDC_MINT,
    rentVault: RENT_VAULT,
  });
  const table = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
  const player = createNoopSigner(PLAYER);
  const quote: CollectorCryptSettleQuote = {
    price: "51000000",
    expiresAt: 1_795_364_000,
    quoteId: "123456789",
    destinationOwner: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
    memo,
    ed25519Instruction: {
      programId: "Ed25519SigVerify111111111111111111111111111",
      data: Buffer.alloc(176).toString("base64"),
    },
    treasury: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
    quoteMarker: "HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv",
    rentVault: RENT_VAULT,
  };
  const [destination] = await findAssociatedTokenPda({
    owner: PLAYER,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
  const instructions = [
    await getCreateAssociatedTokenIdempotentInstructionAsync({
      payer: player,
      owner: PLAYER,
      mint: USDC_MINT,
    }),
    ...(await settleInstructions({
      loan,
      player: PLAYER,
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
      policy: POLICY,
      rentDestination: address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr"),
      playerDestination: destination,
      quote,
    })),
  ];
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(PLAYER, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: "11111111111111111111111111111111" as never, lastValidBlockHeight: 1n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, { [table]: entries }),
  );
  return getTransactionEncoder().encode(compileTransaction(message)).length;
}

describe("the Player's own pNFT Settle, as the app sends it", () => {
  it("fits one packet with our own lookup table, the Player's USDC account creation and a Quote memo of 21 bytes", async () => {
    expect(await size("0123456789012345678901")).toBeLessThanOrEqual(LIMIT);
  });

  it("fits one packet with the longest memo the program's pNFT Settle accepts, 100 bytes", async () => {
    expect(await size("m".repeat(PNFT_SETTLE_MEMO_MAX_LEN))).toBeLessThanOrEqual(LIMIT);
  });

  it("is refused by the SDK before it is built when the memo is over 100 bytes, so a 256-byte memo (1,264 bytes) never reaches the wallet", async () => {
    await expect(size("m".repeat(PNFT_SETTLE_MEMO_MAX_LEN + 1))).rejects.toThrow(/over the 100-byte limit/);
  });

  it("the app's own packet check refuses anything over 1,232 bytes and agrees with the SDK's limit", () => {
    expect(LIMIT).toBe(PACKET_LIMIT);
    expect(() => assertFits(new Uint8Array(LIMIT + 1))).toThrow(/too large to send/);
    expect(() => assertFits(new Uint8Array(LIMIT))).not.toThrow();
  });
});
