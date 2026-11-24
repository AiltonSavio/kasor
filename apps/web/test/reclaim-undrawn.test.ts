import { CARD_MARGIN_PROGRAM_ADDRESS } from "@card-margin/sdk";
import { AccountRole, address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { undrawnReclaimInstruction } from "../src/lib/txs";

describe("taking back a Card that was only deposited", () => {
  it("passes no Config and no USDC accounts, so it works before and after the Config migration", async () => {
    const card = address("So11111111111111111111111111111111111111112");
    const instruction = await undrawnReclaimInstruction(
      address("11111111111111111111111111111111"),
      card,
      7n,
    );
    const config = instruction.accounts.filter((a) => a.address === CARD_MARGIN_PROGRAM_ADDRESS);
    expect(config.length).toBeGreaterThan(0);
    for (const slot of config) expect(slot.role).toBe(AccountRole.READONLY);
    expect(instruction.accounts.some((a) => a.address === card)).toBe(true);
  });
});
