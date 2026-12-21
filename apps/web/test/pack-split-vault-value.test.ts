import { address } from "@solana/kit";
import { expect, it } from "vitest";
import policy from "../../service/test/fixtures/policy-devnet.json";
import { vaultValue } from "../src/server/packSplit/vaultValue";
import rounded from "./fixtures/cc-quote-rounded.json";

const value = (stated: number, quote: unknown = rounded.quote) =>
  vaultValue({
    quote,
    holder: rounded.seller,
    card: rounded.card,
    stated,
    buybackBps: rounded.buybackBps,
    policy: {
      ccProgram: address(policy.owner),
      usdcMint: address(rounded.quote.paymentMint),
      policyData: new Uint8Array(Buffer.from(policy.data, "base64")),
    },
    now: rounded.quote.expiresAt - 60,
  });

it("takes a value whose share the Vault rounded to the cent: 85% of $40.18 is signed as $34.15", async () => {
  expect(await value(40.18)).toMatchObject({ cents: 4_018, quote: { price: "34150000" } });
});

it("refuses a value two cents away from the signed price, and any quoted price that was not signed", async () => {
  for (const stated of [40.16, 40.2, 125])
    expect(await value(stated), `${stated}`).toEqual({ refused: "price-differs" });
  expect(await value(40.18, { ...rounded.quote, price: "34153000" })).toEqual({
    refused: "not-for-this-custody",
  });
});
