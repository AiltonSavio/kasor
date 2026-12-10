import { getBase58Decoder } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/chain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/chain")>()),
  confirmSignature: async () => undefined,
}));

import { fetchCardImage } from "../src/lib/cards";
import { usdcChange } from "../src/lib/claimRead";
import { SalePriceChanged } from "../src/lib/errorWords";
import { sellCard } from "../src/lib/flow";
import { formatOwed, owedToTheCent } from "../src/lib/money";
import { describeBet } from "../src/lib/predict/words";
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

describe("a checkout window hears of its sale as soon as it is signed", () => {
  it("is told the sale's signature before the sale is sent", async () => {
    const bytes = new Uint8Array([1, ...new Array(64).fill(7), 0, 1, 2]);
    const order: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/buyback"))
          return json({
            serializedTransaction: Buffer.from(bytes).toString("base64"),
            refundAmount: 13_000_000,
          });
        order.push("sent");
        return json({ signature: "sig", confirmationStatus: "confirmed" });
      }),
    );
    const wallet = { name: "test", address: "Ana", signTransaction: async (tx: Uint8Array) => tx } as never;
    await sellCard(wallet, "Card", undefined, (signature) => order.push(`signed ${signature}`));
    expect(order).toEqual([`signed ${getBase58Decoder().decode(new Uint8Array(64).fill(7))}`, "sent"]);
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

  it("keeps the payout unknown when the transaction is missing balance or ownership data", () => {
    const post = [balance(OWNER, "238576400")];
    expect(usdcChange({ postTokenBalances: post }, OWNER, USDC)).toBeUndefined();
    expect(usdcChange({ preTokenBalances: [], postTokenBalances: [] }, OWNER, USDC)).toBeUndefined();
    expect(
      usdcChange(
        { preTokenBalances: [{ ...post[0], owner: undefined }], postTokenBalances: post },
        OWNER,
        USDC,
      ),
    ).toBeUndefined();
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
    expect(simulatedTicketNote("trade", "$30")).toMatch(/^Practice trade on devnet: no order is placed\. /);
    expect(simulatedTicketNote("trade", "$30", false)).toBe(
      "Practice trade: no order is placed. The $30 you borrow stays in your wallet and the trade's profit or loss is not paid out.",
    );
  });

  it("the line under a bet or trade just placed", () => {
    expect(SIMULATED_RESULT_LINE).toBe("Practice: no order was placed");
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
    expect(trustedParts(glaceon).catalogue).toBe(true);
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

describe("a Card's picture never holds its row back", () => {
  const URI = "https://arweave.net/qjuCjdAwkF2yk_X9y9BzGyfHZiZ4HyBYHTj-jA4kEcc";
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  };

  it("metadata that does not answer in time gives no picture instead of an endless wait (78 s on the Seeker)", async () => {
    const never = ((_: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as never;
    const started = Date.now();
    expect(await fetchCardImage(URI, { fetch: never, storage: memory(), timeoutMs: 40 })).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("Arweave metadata is read once per browser; another host's is read each time", async () => {
    const storage = memory();
    const fetchFn = vi.fn(async () => json({ image: "https://nft-dev.collectorcrypt.com/front/1" }));
    expect(await fetchCardImage(URI, { fetch: fetchFn as never, storage })).toBe(
      "https://nft-dev.collectorcrypt.com/front/1",
    );
    expect(await fetchCardImage(URI, { fetch: fetchFn as never, storage })).toBe(
      "https://nft-dev.collectorcrypt.com/front/1",
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await fetchCardImage("https://example.com/meta.json", { fetch: fetchFn as never, storage });
    await fetchCardImage("https://example.com/meta.json", { fetch: fetchFn as never, storage });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("a failed read is not remembered", async () => {
    const storage = memory();
    const down = vi.fn(async () => new Response("no", { status: 502 }));
    expect(await fetchCardImage(URI, { fetch: down as never, storage })).toBeUndefined();
    const up = vi.fn(async () => json({ image: "https://x/y.png" }));
    expect(await fetchCardImage(URI, { fetch: up as never, storage })).toBe("https://x/y.png");
  });
});

describe("a simulated bet that has not filled holds no money", () => {
  it("says so only for a real order", () => {
    expect(describeBet({ kind: "unfilled" }, null, { simulated: true }).line).toBe(
      "Your bet is placed and has not filled yet.",
    );
    expect(describeBet({ kind: "unfilled" }, null).line).toContain("The money is held for it, not lost.");
  });
});
