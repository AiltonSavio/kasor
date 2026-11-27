// Found by the review of the Seeker QA fixes on 2026-11-27: each is the same class of fault as one the phone found.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/chain")>()),
  confirmSignature: async () => undefined,
}));

import { usdcChange } from "../src/lib/claim";
import { SalePriceChanged, sellCard } from "../src/lib/flow";
import { formatOwed, owedToTheCent } from "../src/lib/money";
import { SIMULATED_RESULT_LINE, simulatedTicketNote } from "../src/lib/simulated";
import { type BetRow, buildSections } from "../src/lib/yoursSections";
import { factsFromRecords, trustedParts } from "../src/server/cardData";
import { betRow } from "./fixtures/yours-rows";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown) => new Response(JSON.stringify(body));

describe("a direct Sell is sent only at the price its button named", () => {
  const signed: Uint8Array[] = [];
  const wallet = {
    name: "test",
    address: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
    signTransaction: async (tx: Uint8Array) => {
      signed.push(tx);
      return tx;
    },
  } as never;
  const offer = (refund: number) => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.endsWith("/buyback")) return json({ serializedTransaction: "AAAA", refundAmount: refund });
        if (url.endsWith("/submitTransaction"))
          return json({ signature: "sig", confirmationStatus: "confirmed" });
        throw new Error(`unexpected ${url}`);
      }),
    );
    return calls;
  };

  it("an offer below the button's price is not signed or sent, and says the price changed", async () => {
    signed.length = 0;
    const calls = offer(12_000_000);
    const error = await sellCard(wallet, "Card", 13_000_000n).catch((e) => e);
    expect(error).toBeInstanceOf(SalePriceChanged);
    expect((error as SalePriceChanged).offered).toBe(12_000_000n);
    expect(signed).toHaveLength(0);
    expect(calls.some((u) => u.endsWith("/submitTransaction"))).toBe(false);
  });

  it("the price on the button, or a better one, is sold", async () => {
    signed.length = 0;
    offer(13_000_000);
    expect(await sellCard(wallet, "Card", 13_000_000n)).toEqual({ signature: "sig", refund: 13_000_000n });
    offer(13_500_000);
    expect((await sellCard(wallet, "Card", 13_000_000n)).refund).toBe(13_500_000n);
    expect(signed).toHaveLength(2);
  });
});

describe("the amount a Collect paid is read from its own transaction", () => {
  const OWNER = "5vMFVWdrPWrjv4pwzhhQ3VKFpZEsYm1KnfGymvfGaSVb";
  const USDC = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
  const balance = (owner: string, amount: string, mint = USDC) => ({
    mint,
    owner,
    uiTokenAmount: { amount },
  });

  it("is the wallet's own USDC change: 232.6764 to 238.5764 is exactly 5.9 (the Seeker's Collect)", () => {
    const meta = {
      preTokenBalances: [balance(OWNER, "232676400"), balance("Claim", "5900000")],
      postTokenBalances: [balance(OWNER, "238576400"), balance("Claim", "0")],
    };
    expect(usdcChange(meta, OWNER, USDC)).toBe(5_900_000n);
  });

  it("counts a wallet whose USDC account the Collect created, and ignores other mints", () => {
    const meta = {
      preTokenBalances: [balance(OWNER, "7", "OtherMint")],
      postTokenBalances: [balance(OWNER, "7", "OtherMint"), balance(OWNER, "5900000")],
    };
    expect(usdcChange(meta, OWNER, USDC)).toBe(5_900_000n);
  });
});

describe("amounts owed round up everywhere, and a total is the sum of what its rows show", () => {
  it("a $9.75 Loan at 1% owes 9.8475: $9.85, never $9.84", () => {
    expect(formatOwed(9_847_500n)).toBe("$9.85");
    expect(formatOwed(97_500n)).toBe("$0.10");
    expect(owedToTheCent(9_847_500n)).toBe(9_850_000n);
    expect(owedToTheCent(9_850_000n)).toBe(9_850_000n);
  });

  it("two rows of $9.85 and $13.82 total $23.67, not the $23.66 their exact sum would round to", () => {
    const row = (owed: bigint): BetRow => ({ ...betRow, card: String(owed), owed });
    const { totals } = buildSections([row(9_847_500n), row(13_816_800n)]);
    expect(totals.owed).toBe(23_670_000n);
  });
});

describe("what is simulated says so wherever it is named", () => {
  it("a trade's note does not blame devnet where the trade is simulated on another network", () => {
    expect(simulatedTicketNote("trade", "$30")).toMatch(/^Simulated on devnet: /);
    expect(simulatedTicketNote("trade", "$30", false)).toBe(
      "Simulated: the $30 you borrow stays in your wallet and the trade's profit or loss is not paid out.",
    );
  });

  it("the line under a bet or trade just placed", () => {
    expect(SIMULATED_RESULT_LINE).toBe("Simulated: no order was placed");
  });
});

describe("a catalogue entry is the Card's own only when its card name is too", () => {
  const leafeon = {
    itemName: "2007 #nan Leafeon LV.X-Holo 1st Edition PSA 10 Japanese Diamond & Pearl Dawn Dash Pokemon",
    category: "Pokemon",
    set: "Pokemon Japanese Diamond & Pearl Dawn Dash",
    year: 2007,
    parallel: "1st Edition",
    gradingCompany: "PSA",
    grade: "GEM-MT 10",
    gemrateCardName: "Leafeon LV.X-Holo",
  };

  it("another card of the same set and year does not lend its Parallel", () => {
    const glaceon = { ...leafeon, gemrateCardName: "Glaceon LV.X-Holo", parallel: "Unlimited" };
    expect(trustedParts(glaceon).catalogue).toBe(true); // "LV.X-Holo" is shared: half of the name's words
    const mew = { ...leafeon, gemrateCardName: "Mew Gold Star", parallel: "Unlimited" };
    expect(trustedParts(mew).catalogue).toBe(false);
    expect(factsFromRecords(mew, undefined, "mainnet").map((f) => f.label)).toEqual(["Grade"]);
  });

  it("an item name that shortens its set still keeps the set, year and Parallel", () => {
    const record = {
      ...leafeon,
      itemName: "2021 #003 Charizard Vmax PSA 10 Japanese Vmax Climax",
      set: "Pokemon Japanese Sword & Shield Vmax Climax",
      year: 2021,
      parallel: "Holo",
      gemrateCardName: "Charizard Vmax",
    };
    const facts = factsFromRecords(record, undefined, "mainnet");
    expect(facts.find((f) => f.label === "Set")?.value).toBe("Pokemon Japanese Sword & Shield Vmax Climax");
    expect(facts.find((f) => f.label === "Parallel")?.value).toBe("Holo");
  });
});
