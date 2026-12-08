import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DEPOSIT_CARD_DISCRIMINATOR,
  DEPOSIT_COMPRESSED_DISCRIMINATOR,
  DEPOSIT_PNFT_DISCRIMINATOR,
  FOUNDATION_RULE_SET_ADDRESS,
  KASOR_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import { AccountRole, address, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { depositInstructions } from "../src/lib/standardTx";

const PLAYER = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
const CARD = address("D99iUG9n5xhP35KE6mNDyfPzKXzyidT3D3q64iu4WfZx");
const _POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const _RENT = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");

const programCalls = (instructions: Instruction[]) =>
  instructions
    .filter((i) => i.programAddress === KASOR_PROGRAM_ADDRESS)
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
    const deposit = ix.find((i) => i.programAddress === KASOR_PROGRAM_ADDRESS);
    expect(deposit?.accounts?.find((a) => a.address === PLAYER)?.role).toBe(AccountRole.WRITABLE_SIGNER);
  });

  it("a compressed Card uses deposit_compressed, with the leaf and proof read from the DAS API just before", async () => {
    const answer = (name: string) =>
      JSON.parse(
        readFileSync(
          fileURLToPath(new URL(`../../../programs/kasor/tests/fixtures/cnft/${name}.json`, import.meta.url)),
          "utf8",
        ),
      ).result;
    const asset = answer("das_get_asset");
    const owner = address(asset.ownership.owner);
    const card = address(asset.id);
    const asked: string[] = [];
    const das = async (method: "getAsset" | "getAssetProof") => {
      asked.push(method);
      return method === "getAsset" ? asset : answer("das_get_asset_proof");
    };
    const ix = await depositInstructions({ standard: "compressed", player: owner, card, ruleSet: null, das });
    expect(programCalls(ix)).toEqual([Array.from(DEPOSIT_COMPRESSED_DISCRIMINATOR)]);
    const deposit = ix.find((i) => i.programAddress === KASOR_PROGRAM_ADDRESS);
    expect(deposit?.accounts?.slice(-6).every((a) => a.role === AccountRole.READONLY)).toBe(true);
    expect(asked.sort()).toEqual(["getAsset", "getAssetProof"]);
    await expect(
      depositInstructions({
        standard: "compressed",
        player: owner,
        card,
        ruleSet: null,
        das: async () => null,
      }),
    ).rejects.toThrow(/read again/);
  });

  it("refuses a Card of no supported standard", async () => {
    await expect(
      depositInstructions({ standard: "unsupported", player: PLAYER, card: CARD, ruleSet: null }),
    ).rejects.toThrow(/cannot be borrowed/);
  });
});
