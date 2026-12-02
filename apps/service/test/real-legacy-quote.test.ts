// The one real Quote for a legacy Token Metadata Card: mainnet's API, 2026-12-02, for Card Ev4HXPM5's owner, beside the
// same API's answer when our Custody PDA (which did not hold the Card) was named as seller. It pins the word a legacy
// Quote for a wallet carries in `standard` (a Quote for a Card held by a program address has not been seen) and the body
// of a NOT_OWNER refusal.
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { classifyQuoteFailure, readQuote } from "../src/cc";
import { QUOTE_STANDARD_LEGACY } from "../src/legacy-asset";
import { quoteProblem, readPolicySigner } from "../src/quote";
import recorded from "./fixtures/quote-legacy-mainnet.json";
import { MAINNET_POLICY } from "./legacy-fixtures";
import { CC_PROGRAM } from "./support";

const MAINNET_USDC = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const CARD = address(recorded.holder.request.nftAddress);
const HOLDER = address(recorded.holder.request.playerAddress);
const CUSTODY = address(recorded.custody.request.playerAddress);
const policyData = MAINNET_POLICY.data;
const quote = readQuote(recorded.holder.response);
if (!quote) throw new Error("the recorded legacy Quote no longer parses");

/** `quoteProblem` calls the Quote's seller `custody`; here it is whichever holder the Quote was asked for. */
const context = (seller: string, now: number) => ({
  ccProgram: CC_PROGRAM,
  usdcMint: MAINNET_USDC,
  custody: address(seller),
  card: CARD,
  policyData,
  now,
});

describe("a legacy Card's Quote from mainnet's API", () => {
  it("names the legacy standard the Attestor and the Bot expect", () => {
    expect(recorded.holder.response.quote.standard).toBe(QUOTE_STANDARD_LEGACY);
  });

  it("is signed by the quote signer mainnet's policy names, for the holder it was asked for", async () => {
    expect(readPolicySigner(policyData)).toBe("GachaNgyXTU3zFogQ8Z5jR2BLXs8215X2AtEH18VxJq3");
    expect(await quoteProblem(quote, context(HOLDER, quote.expiresAt - 300))).toBeNull();
  });

  it("does not pass for our Custody, which it does not name", async () => {
    expect(await quoteProblem(quote, context(CUSTODY, quote.expiresAt - 300))).toBe("not-for-this-custody");
  });
});

describe("the same API asked for a Quote naming our Custody, which did not hold the Card", () => {
  it("refuses with 403 NOT_OWNER, which the service reads as not-owner", () => {
    expect(recorded.custody.status).toBe(403);
    expect(recorded.custody.response).toEqual({
      error: "This wallet does not hold the card",
      code: "NOT_OWNER",
    });
    expect(classifyQuoteFailure(recorded.custody.status, JSON.stringify(recorded.custody.response))).toBe(
      "not-owner",
    );
  });
});
