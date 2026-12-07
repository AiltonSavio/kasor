import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import networks from "../src/lib/pm/networks.json";
import { creatorFunds, keepFunded } from "../src/server/pm-funds";

const CREATOR = "BVrvVxpEEfYDNmHfNofvzJGUYxDZepzr1aefzdVEbRAn";

function wallet(usdc: number, sol: number) {
  const held = { usdc, sol };
  const lines: string[] = [];
  return {
    held,
    lines,
    read: vi.fn(async () => ({ ...held })),
    mintUsdc: vi.fn(async (amount: number) => {
      held.usdc += amount;
      return "mint-signature";
    }),
    log: (line: string) => lines.push(line),
  };
}

describe("keeping the market creator funded before the day's markets open", () => {
  it("mints devnet USDC up to ten days of seeds when under three days are left, then reports the new balance", async () => {
    const w = wallet(10, 2);
    const after = await keepFunded({ creator: CREATOR, seed: 25, ...w });
    expect(w.mintUsdc).toHaveBeenCalledWith(490);
    expect(after.usdc).toBe(500);
    expect(w.lines.join("\n")).not.toContain("LOW FUNDS");
  });

  it("mints nothing while three days of seeds are left", async () => {
    const w = wallet(150, 2);
    await keepFunded({ creator: CREATOR, seed: 25, ...w });
    expect(w.mintUsdc).not.toHaveBeenCalled();
  });

  it("logs the balances and the days they last on every run", async () => {
    const w = wallet(517, 1.08);
    await keepFunded({ creator: CREATOR, seed: 25, ...w });
    expect(w.lines[0]).toBe(`FUNDS ${CREATOR} holds 517.00 USDC (10 days) and 1.080 SOL (15 days).`);
  });

  it("warns with the days left when SOL is under seven days of rent, which it cannot mint", async () => {
    const w = wallet(500, 0.2);
    await keepFunded({ creator: CREATOR, seed: 25, ...w });
    expect(w.lines.filter((l) => l.startsWith("LOW FUNDS:"))).toEqual([
      `LOW FUNDS: ${CREATOR} holds 0.200 SOL, about 2 days of markets. Send SOL to ${CREATOR}.`,
    ]);
  });

  it("gives no warning while seven days of SOL are left", async () => {
    const w = wallet(500, 0.49);
    await keepFunded({ creator: CREATOR, seed: 25, ...w });
    expect(w.lines.some((l) => l.startsWith("LOW FUNDS:"))).toBe(false);
  });

  it("warns instead of minting when there is no faucet for the creator's currency", async () => {
    const w = wallet(10, 2);
    await keepFunded({ creator: CREATOR, seed: 25, ...w, mintUsdc: undefined });
    expect(w.lines.filter((l) => l.startsWith("LOW FUNDS:"))).toEqual([
      `LOW FUNDS: ${CREATOR} holds 10.00 USDC, under one day of markets. Send USDC to ${CREATOR}.`,
    ]);
  });

  it("keeps going and warns when the faucet fails, so the day's markets still try to open", async () => {
    const w = wallet(10, 2);
    w.mintUsdc.mockRejectedValueOnce(new Error("blockhash not found"));
    const after = await keepFunded({ creator: CREATOR, seed: 25, ...w });
    expect(after.usdc).toBe(10);
    expect(w.lines.some((l) => l.includes("the faucet failed (blockhash not found)"))).toBe(true);
  });
});

describe("the creator's faucet", () => {
  const op = (network: "devnet" | "mainnet", mint: string) => ({
    network,
    mint: new PublicKey(mint),
    key: Keypair.generate(),
    conn: {} as never,
  });

  it("exists on devnet for the devnet USDC the faucet mints", () => {
    expect(creatorFunds(op("devnet", networks.devnet.loanMint)).mintUsdc).toBeTypeOf("function");
  });

  it("never exists on mainnet", () => {
    expect(creatorFunds(op("mainnet", networks.mainnet.loanMint)).mintUsdc).toBeUndefined();
  });

  it("mints nothing for the sponsor's devnet currency, which the faucet does not make", () => {
    expect(creatorFunds(op("devnet", networks.devnet.sponsorMint)).mintUsdc).toBeUndefined();
  });
});
