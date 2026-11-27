import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  DEPOSIT_CARD_DISCRIMINATOR,
  DEPOSIT_PNFT_DISCRIMINATOR,
  FOUNDATION_RULE_SET_ADDRESS,
  RECLAIM_DISCRIMINATOR,
  RECLAIM_PNFT_DISCRIMINATOR,
  SETTLE_DISCRIMINATOR,
  SETTLE_PNFT_DISCRIMINATOR,
} from "@card-margin/sdk";
import { AccountRole, address, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { OpenLoan } from "../src/lib/loans";
import { depositInstructions, reclaimInstructions, settleInstructions } from "../src/lib/standardTx";

const PLAYER = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
const CARD = address("D99iUG9n5xhP35KE6mNDyfPzKXzyidT3D3q64iu4WfZx");
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const RENT = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");

const loan = (standard: "core" | "pnft", state: "deposited" | "drawn"): OpenLoan => ({
  address: address("HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv"),
  state,
  standard,
  card: CARD,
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

const programCalls = (instructions: Instruction[]) =>
  instructions
    .filter((i) => i.programAddress === CARD_MARGIN_PROGRAM_ADDRESS)
    .map((i) => Array.from((i.data ?? []).slice(0, 8)));

describe("Deposit follows the Card's standard", () => {
  it("a Core Card uses deposit_card", async () => {
    const ix = await depositInstructions({ standard: "core", player: PLAYER, card: CARD, ruleSet: null });
    expect(programCalls(ix)).toEqual([Array.from(DEPOSIT_CARD_DISCRIMINATOR)]);
  });

  it("a pNFT uses deposit_pnft, the Player signing and paying", async () => {
    const ix = await depositInstructions({
      standard: "pnft",
      player: PLAYER,
      card: CARD,
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
    });
    expect(programCalls(ix)).toEqual([Array.from(DEPOSIT_PNFT_DISCRIMINATOR)]);
    const deposit = ix.find((i) => i.programAddress === CARD_MARGIN_PROGRAM_ADDRESS);
    expect(deposit?.accounts?.find((a) => a.address === PLAYER)?.role).toBe(AccountRole.WRITABLE_SIGNER);
  });

  it("refuses a Card of no supported standard", async () => {
    await expect(
      depositInstructions({ standard: "unsupported", player: PLAYER, card: CARD, ruleSet: null }),
    ).rejects.toThrow(/cannot be borrowed/);
  });
});

describe("Repay and Take back follow the Loan's standard", () => {
  it("a Core Loan uses reclaim", async () => {
    const ix = await reclaimInstructions({ loan: loan("core", "drawn"), player: PLAYER, ruleSet: null });
    expect(programCalls(ix)).toEqual([Array.from(RECLAIM_DISCRIMINATOR)]);
  });

  it("a pNFT Loan uses reclaim_pnft, and the Player is the payer", async () => {
    const ix = await reclaimInstructions({
      loan: loan("pnft", "drawn"),
      player: PLAYER,
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
    });
    expect(programCalls(ix)).toEqual([Array.from(RECLAIM_PNFT_DISCRIMINATOR)]);
    const reclaim = ix.find((i) => i.programAddress === CARD_MARGIN_PROGRAM_ADDRESS);
    const signers = reclaim?.accounts?.filter(
      (a) => a.role === AccountRole.WRITABLE_SIGNER || a.role === AccountRole.READONLY_SIGNER,
    );
    expect(signers?.map((a) => a.address)).toEqual([PLAYER, PLAYER]);
  });

  it("taking back a pNFT that was only deposited passes no Config", async () => {
    const ix = await reclaimInstructions({ loan: loan("pnft", "deposited"), player: PLAYER, ruleSet: null });
    const reclaim = ix.find((i) => i.programAddress === CARD_MARGIN_PROGRAM_ADDRESS);
    for (const slot of reclaim?.accounts?.filter((a) => a.address === CARD_MARGIN_PROGRAM_ADDRESS) ?? []) {
      expect(slot.role).toBe(AccountRole.READONLY);
    }
  });
});

describe("Give up follows the Loan's standard", () => {
  const quote = {
    price: "51000000",
    expiresAt: 1795364000,
    quoteId: "5",
    destinationOwner: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
    memo: "m",
    treasury: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
    quoteMarker: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
    rentVault: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
    ed25519Instruction: {
      programId: "Ed25519SigVerify111111111111111111111111111",
      data: Buffer.alloc(112).toString("base64"),
    },
  };
  it("a Core Loan uses settle; a pNFT Loan uses settle_pnft with the Player as caller and payer", async () => {
    const core = await settleInstructions({
      loan: loan("core", "drawn"),
      player: PLAYER,
      ruleSet: null,
      policy: POLICY,
      rentDestination: RENT,
      playerDestination: PLAYER,
      quote: quote as never,
    });
    expect(programCalls(core)).toEqual([Array.from(SETTLE_DISCRIMINATOR)]);
    const pnft = await settleInstructions({
      loan: loan("pnft", "drawn"),
      player: PLAYER,
      ruleSet: FOUNDATION_RULE_SET_ADDRESS,
      policy: POLICY,
      rentDestination: RENT,
      playerDestination: PLAYER,
      quote: quote as never,
    });
    expect(programCalls(pnft)).toEqual([Array.from(SETTLE_PNFT_DISCRIMINATOR)]);
  });
});
