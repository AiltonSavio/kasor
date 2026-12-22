import { address } from "@solana/kit";
import { expect, it } from "vitest";
import policy from "../../service/test/fixtures/policy-devnet.json";
import { signedPrice } from "../src/server/rooms/battleValue";
import rounded from "./fixtures/cc-quote-rounded.json";

// A Quote Collector Crypt signed on devnet. Its memo names the Pack the Card came from.
const memo = rounded.quote.memo.split(":")[0];
const ask = (change: object = {}, quote: unknown = rounded.quote) =>
  signedPrice({
    quote,
    holder: address(rounded.seller),
    card: address(rounded.card),
    memo,
    policy: {
      ccProgram: address(policy.owner),
      usdcMint: address(rounded.quote.paymentMint),
      policyData: new Uint8Array(Buffer.from(policy.data, "base64")),
    },
    ...change,
  });

it("takes the price the Vault signed, long after its Quote ran out", async () => {
  expect(await ask()).toEqual({
    card: rounded.card,
    holder: rounded.seller,
    destination: rounded.quote.destinationOwner,
    price: BigInt(rounded.quote.price),
    expiresAt: rounded.quote.expiresAt,
    quoteId: rounded.quote.quoteId,
    verification: rounded.quote.ed25519Instruction.data,
  });
});
it("refuses a price nobody signed, or one signed for another holder", async () => {
  for (const bad of [
    ask({}, { ...rounded.quote, price: "99000000" }),
    ask({ holder: address(rounded.card) }),
    ask({}, null),
  ])
    expect(await bad).toBeUndefined();
});
it("says so when a signed price names another Pack", async () => {
  await expect(ask({ memo: "cc-00000000-0000-0000-0000-000000000000" })).rejects.toMatchObject({
    name: "QuoteMemoMismatch",
  });
});
