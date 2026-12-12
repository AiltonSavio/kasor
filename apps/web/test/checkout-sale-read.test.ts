import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { saleFromTransaction } from "@/server/checkout/sale";

const DEVNET_USDC = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
/** A held Card sold back on devnet (`4XjH…Jx7H`): Collector Crypt's payer co-signs, the Card moves by Core, 19 USDC in. */
const devnetSale = () =>
  JSON.parse(
    readFileSync(new URL("./fixtures/checkout/devnet-card-sale.json", import.meta.url), "utf8"),
  ) as unknown;

describe("reading a Card's sale from its transaction", () => {
  it("reads the signers, the Core transfer of the Card and each owner's USDC change", () => {
    const read = saleFromTransaction(devnetSale(), DEVNET_USDC);
    expect(read).toMatchObject({
      failed: false,
      signers: [
        "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv",
        "D5NeN4JMo5V626KzVop1qZ66HQnCEGVCdt7rCvJ6AKzD",
      ],
      usdcChange: {
        D5NeN4JMo5V626KzVop1qZ66HQnCEGVCdt7rCvJ6AKzD: 19_000_000n,
        A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv: -19_000_000n,
      },
      blockTime: 1796343131,
    });
    expect(read?.instructions).toContainEqual({
      program: "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d",
      accounts: expect.arrayContaining(["BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR"]),
    });
  });

  it("counts no USDC of another mint", () => {
    expect(
      saleFromTransaction(devnetSale(), "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")?.usdcChange,
    ).toEqual({});
  });

  it("requires explicit success and complete USDC balances before computing proceeds", () => {
    for (const missing of ["err", "preTokenBalances", "postTokenBalances"]) {
      const tx = devnetSale() as { meta: Record<string, unknown> };
      delete tx.meta[missing];
      expect(saleFromTransaction(tx, DEVNET_USDC), missing).toBeUndefined();
    }
  });

  it("reads a failed transaction as failed, and an empty answer as not there", () => {
    const tx = devnetSale() as { meta: { err: unknown } };
    tx.meta.err = { InstructionError: [1, "Custom"] };
    expect(saleFromTransaction(tx, DEVNET_USDC)?.failed).toBe(true);
    expect(saleFromTransaction(null, DEVNET_USDC)).toBeUndefined();
  });
});
