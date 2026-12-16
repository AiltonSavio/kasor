import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildExit,
  type CollectorCryptSettleQuote,
  FOUNDATION_RULE_SET_ADDRESS,
  getPnftLookupTableAddresses,
  PACKET_LIMIT,
  SHARED_PACKET_MEMO_MAX_LEN,
  transactionSize,
} from "@kasor/sdk";
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { USDC_MINT } from "../src/lib/config";
import type { OpenLoan } from "../src/lib/loans";
import { parseLookupTable } from "../src/lib/lookupTable";
import { assertFits } from "../src/lib/txs";
import { memoryExitChain } from "./helpers/exit-accounts";

const fixtures = fileURLToPath(new URL("../../../programs/kasor/tests/fixtures/pnft/", import.meta.url));
const flat = (file: string) =>
  JSON.parse(readFileSync(`${fixtures}${file}.json`, "utf8")) as { pubkey: string; data: string };

const PLAYER = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
const _POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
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

async function build(memo: string) {
  const entries = await getPnftLookupTableAddresses({
    collectorCryptEntries: parseLookupTable(Buffer.from(flat("cc_lookup_table.devnet").data, "base64")),
    usdcMint: USDC_MINT,
    rentVault: RENT_VAULT,
  });
  const table = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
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
  const metadata = new Uint8Array(Buffer.from(flat("pnft_metadata.devnet").data, "base64"));
  return buildExit(memoryExitChain({ loan, metadata }, { [table]: entries }), {
    kind: "settle",
    quote,
    card: loan.card,
    loanNumber: loan.loanNumber,
    by: PLAYER,
  });
}

async function size(memo: string): Promise<number> {
  const built = await build(memo);
  if (!built.ok) throw new Error(`${built.reason}: ${built.detail}`);
  expect(built.notes).toEqual({
    standard: "pnft",
    ruleSet: { kind: "named", ruleSet: FOUNDATION_RULE_SET_ADDRESS },
    lookupTable: { state: "used" },
    repays: false,
  });
  return transactionSize(built.transaction);
}

describe("the Player's own pNFT Settle, as the app sends it", () => {
  it("fits one packet with our own lookup table, the Player's USDC account creation and a Quote memo of 21 bytes", async () => {
    expect(await size("0123456789012345678901")).toBeLessThanOrEqual(LIMIT);
  });

  it("fits one packet with the longest memo the program's pNFT Settle accepts, 100 bytes", async () => {
    expect(await size("m".repeat(SHARED_PACKET_MEMO_MAX_LEN))).toBeLessThanOrEqual(LIMIT);
  });

  it("is refused by the SDK before it is built when the memo is over 100 bytes, so a 256-byte memo (1,264 bytes) never reaches the wallet", async () => {
    const built = await build("m".repeat(SHARED_PACKET_MEMO_MAX_LEN + 1));
    expect(built).toMatchObject({ ok: false, reason: "memo-too-long" });
    expect(!built.ok && built.detail).toMatch(/over the 100-byte limit/);
  });

  it("the app's own packet check refuses anything over 1,232 bytes and agrees with the SDK's limit", () => {
    expect(LIMIT).toBe(PACKET_LIMIT);
    expect(() => assertFits(new Uint8Array(LIMIT + 1))).toThrow(/too large to send/);
    expect(() => assertFits(new Uint8Array(LIMIT))).not.toThrow();
  });
});
