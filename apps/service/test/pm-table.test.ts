import { type PmMarket, pmMarketTableAddresses } from "@card-margin/sdk";
import { address, generateKeyPairSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { marketTableAdditions } from "../src/pm-swap";

async function aMarket(): Promise<PmMarket> {
  const keys = (await Promise.all(Array.from({ length: 5 }, () => generateKeyPairSigner()))).map(
    (k) => k.address,
  );
  return {
    address: keys[0] as never,
    authority: keys[1] as never,
    collateralMint: address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr"),
    yesMint: keys[2] as never,
    noMint: keys[3] as never,
    vault: keys[4] as never,
    startTs: 0n,
    endTs: 1n,
    liquidity: 1n,
    resolved: false,
    winningSide: 0,
    group: address("11111111111111111111111111111111"),
  };
}

describe("adding a market to our market table", () => {
  it("adds, in the order a bet names them, only the market's addresses the table does not hold yet", async () => {
    const keys = (await Promise.all(Array.from({ length: 6 }, () => generateKeyPairSigner()))).map(
      (k) => k.address,
    );
    const market: PmMarket = {
      address: keys[0] as never,
      authority: keys[1] as never,
      collateralMint: address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr"),
      yesMint: keys[2] as never,
      noMint: keys[3] as never,
      vault: keys[4] as never,
      startTs: 0n,
      endTs: 1n,
      liquidity: 1n,
      resolved: false,
      winningSide: 0,
      group: address("11111111111111111111111111111111"),
    };
    const all = await pmMarketTableAddresses(market);
    expect(await marketTableAdditions(market, [])).toEqual(all);
    // the DAO's fee account is shared by every market in this currency: a second market adds the rest
    expect(await marketTableAdditions(market, [all[4] as never, keys[5] as never])).toEqual(
      all.filter((_, i) => i !== 4),
    );
    expect(await marketTableAdditions(market, all)).toEqual([]);
  });

  it("refuses a market that would not fit in the 256 addresses a table holds, and says to start a new table", async () => {
    const market = { ...(await aMarket()) };
    const full = Array.from({ length: 251 }, (_, i) => `${i}` as never);
    await expect(marketTableAdditions(market, full)).rejects.toThrow(/full.*create/);
    expect(await marketTableAdditions(market, full.slice(1))).toHaveLength(6);
  });
});
