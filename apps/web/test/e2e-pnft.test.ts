import { address } from "@solana/kit";
import { expect, it } from "vitest";
import { pnftPlan, ripUntilPnft } from "../scripts/e2e-pnft";
import { CcError } from "../src/lib/cc";

const settings = {
  PNFT_REVIEWED_RULE_SET_REVISION: "2",
  PNFT_LOOKUP_TABLE: "table",
  CC_BUYBACK_PROGRAM_HASH: "hash",
  ALERT_WEBHOOK_URL: "private",
};

it("leaves Core alone and checks all pNFT settings together without their values", () => {
  expect(pnftPlan({})).toBeUndefined();
  expect(pnftPlan({ CARD_STANDARD: "core", MAX_RIPS: "0" })).toBeUndefined();
  expect(() => pnftPlan({ CARD_STANDARD: "pnft", ALERT_WEBHOOK_URL: " " })).toThrow(
    "Missing Attestor settings: PNFT_REVIEWED_RULE_SET_REVISION, PNFT_LOOKUP_TABLE, CC_BUYBACK_PROGRAM_HASH, ALERT_WEBHOOK_URL",
  );
  expect(() => pnftPlan({ ...settings, CARD_STANDARD: "pnft", PNFT_LOOKUP_TABLE: "" })).toThrow(
    /^Missing Attestor settings: PNFT_LOOKUP_TABLE$/,
  );
});

it("funds the capped number of $2,500 Packs with room for the repayment fee", () => {
  expect(pnftPlan({ ...settings, CARD_STANDARD: "pnft" })).toEqual({ maxRips: 3, usdc: 7550n });
  expect(pnftPlan({ ...settings, CARD_STANDARD: "pnft", MAX_RIPS: "1" })).toEqual({
    maxRips: 1,
    usdc: 2550n,
  });
  for (const MAX_RIPS of ["0", "-1", "1.5", "", "NaN", "999999999999999"]) {
    expect(() => pnftPlan({ ...settings, CARD_STANDARD: "pnft", MAX_RIPS })).toThrow(/MAX_RIPS/);
  }
  expect(() => pnftPlan({ CARD_STANDARD: "pntf" })).toThrow(/CARD_STANDARD/);
});

it.each([address("11111111111111111111111111111111"), null])(
  "prefers the 2,500 USDC machine that pulls pNFTs, counts only paid Packs and deposits with the read rule set %s",
  async (ruleSet) => {
    const attempts: string[] = [];
    const listed: string[] = [];
    const result = await ripUntilPnft(
      2,
      async (code) => {
        attempts.push(code);
        if (attempts.length === 2) throw new CcError("machine is empty", 400, "", true, "generatePack");
        return { card: { address: attempts.length === 1 ? "first" : "second" } };
      },
      async (mint) => (mint === "first" ? { standard: "core" } : { standard: "pnft", ruleSet }),
      (mint) => listed.push(mint),
    );
    expect(attempts).toEqual(["eipokemon_2500", "eipokemon_2500", "eipokemon_1000"]);
    expect(listed).toEqual(["first"]);
    expect(result).toEqual({
      reveal: { card: { address: "second" } },
      target: { standard: "pnft", ruleSet },
    });
  },
);

it("lists every skipped mint and stops at the cap", async () => {
  const listed: string[] = [];
  let paid = 0;
  await expect(
    ripUntilPnft(
      3,
      async () => ({ card: { address: String(++paid) } }),
      async () => ({ standard: "core" }),
      (mint) => listed.push(mint),
    ),
  ).rejects.toThrow("Spent 3 Packs without a pNFT");
  expect(listed).toEqual(["1", "2", "3"]);
  expect(paid).toBe(3);
});

it("never retries an uncertain payment on another machine", async () => {
  let attempts = 0;
  await expect(
    ripUntilPnft(
      6,
      async () => {
        attempts++;
        throw new CcError("timeout", 504);
      },
      async () => ({ standard: "core" }),
      () => {},
    ),
  ).rejects.toThrow("timeout");
  expect(attempts).toBe(1);
});
