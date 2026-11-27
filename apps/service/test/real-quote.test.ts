// The new rule turns any Quote that fails validation into "unknown", which never settles either. So a Quote Collector
// Crypt really signed must pass it. This is the one real recording: the Quote for Card 4jSyN6uP's Custody that a devnet run
// fetched from the devnet API on 2026-11-22, and the devnet read of the policy account whose quote signer signed it.
import { getBase64Encoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { attestDraw } from "../src/attestor";
import { quoteIsForCustody, quoteProblem, readPolicySigner } from "../src/quote";
import { Harness, T0 } from "./bot-harness";
import policy from "./fixtures/policy-devnet.json";
import {
  CARD,
  CC_PROGRAM,
  CUSTODY,
  fakeCc,
  fakeChain,
  NOW,
  OPEN_GATES,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  USDC_MINT,
  world,
} from "./support";

const policyData = new Uint8Array(getBase64Encoder().encode(policy.data));
const context = (now: number) => ({
  ccProgram: CC_PROGRAM,
  usdcMint: USDC_MINT,
  custody: CUSTODY,
  card: CARD,
  policyData,
  now,
});

describe("a Quote Collector Crypt really signed passes the rule", () => {
  it("names the signer the real policy account names", () => {
    expect(readPolicySigner(policyData)).toBe("A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv");
    expect(policy.owner).toBe(CC_PROGRAM);
  });

  it("is accepted by `quoteProblem` at any clock inside its validity, and refused as expired from its expiry on", async () => {
    const expiresAt = REAL_QUOTE.expiresAt;
    expect(await quoteProblem(REAL_QUOTE as never, context(expiresAt - 600))).toBeNull();
    expect(await quoteProblem(REAL_QUOTE as never, context(expiresAt - 1))).toBeNull();
    expect(await quoteProblem(REAL_QUOTE as never, context(expiresAt))).toBe("expired");
  });

  it("is refused for another Card or Custody, and when the policy names another signer, so those checks are not vacuous", async () => {
    const now = REAL_QUOTE.expiresAt - 300;
    expect(await quoteProblem(REAL_QUOTE as never, { ...context(now), card: CUSTODY })).toBe(
      "not-for-this-custody",
    );
    const other = new Uint8Array(policyData);
    other[72] = (other[72] ?? 0) ^ 1;
    expect(await quoteProblem(REAL_QUOTE as never, { ...context(now), policyData: other })).toBe(
      "not-signed-by-the-policy-signer",
    );
  });

  it("is the Quote the Attestor's path accepts, through the same function", async () => {
    expect(
      quoteIsForCustody(REAL_QUOTE as never, {
        ccProgram: CC_PROGRAM,
        usdcMint: USDC_MINT,
        custody: CUSTODY,
        card: CARD,
      }),
    ).toBe(true);
    const w = await world();
    const outcome = await attestDraw(
      {
        card: CARD,
        player: w.player.address,
        principal: (20n * USDC).toString(),
        termsVersion: 3,
        maxFee: "200000",
        minDeadline: (NOW + 900n).toString(),
        quote: REAL_QUOTE,
      },
      {
        attestor: w.attestor,
        chain: fakeChain(w.state),
        cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
        now: () => NOW,
        ...OPEN_GATES,
      },
    );
    expect(outcome.ok).toBe(true);
  });

  it("is settled on by the Bot at the Deadline: the rule does not stop a real Quote", async () => {
    const h = await Harness.create({}, { discoveryIntervalSecs: 100_000_000 });
    h.policyData = policyData;
    h.rawQuotes = true;
    // the recorded Quote is valid until 2026-11-26; the harness clock is T0, long before that
    expect(T0).toBeLessThan(REAL_QUOTE.expiresAt);
    h.quote = () => ({ kind: "quote", quote: REAL_QUOTE as never });
    await h.bot.tick();
    h.now = T0 + 602;
    await h.bot.tick();
    expect(h.events("quote-invalid")).toEqual([]);
    expect(h.sent).toHaveLength(1);
    expect(h.events("loan-settled")).toHaveLength(1);
  });
});
