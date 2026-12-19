import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstruction,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  quoteBuy,
  quoteSwap,
  SwapRefused,
  SwapShort,
  swapInstructions,
  swapTransaction,
} from "../src/lib/tokenSwap";
import noRoute from "./fixtures/jupiter/jupiter-quote-exactout-refused-mihao.json";
import mihaoExactIn from "./fixtures/jupiter/jupiter-quote-mihao.json";
import solExactOut from "./fixtures/jupiter/jupiter-quote-sol.json";
import usdcToSol from "./fixtures/jupiter/jupiter-quote-usdc-sol-exactin.json";
import solInstructions from "./fixtures/jupiter/jupiter-swap-instructions-sol.json";

const SOL = "So11111111111111111111111111111111111111112";
const MIHAO = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";
const GAP = 12_200_000n;

type Answer = { status: number; body: unknown };
function jupiter(...answers: Answer[]) {
  const asked: URL[] = [];
  const get = async (url: string) => {
    asked.push(new URL(url));
    const next = answers.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    return next;
  };
  return { get, asked };
}

describe("quoteSwap: a swap into USDC that covers the gap", () => {
  it.each([
    { inputMint: MIHAO },
    { outputMint: MIHAO },
    { swapMode: "ExactIn" },
    { outAmount: "1" },
    { priceImpactPct: "NaN" },
    { slippageBps: 200 },
    { otherAmountThreshold: "200000000" },
  ])("rejects changed payment terms %o", async (change) => {
    const jup = jupiter({ status: 200, body: { ...solExactOut, ...change } });
    await expect(
      quoteSwap({ inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate: 169_000_000n }, jup.get),
    ).rejects.toThrow("Invalid payment quote");
  });
  it("asks for exactly the gap first: SOL spends at most the quote's threshold and pays the gap to the unit", async () => {
    const jup = jupiter({ status: 200, body: solExactOut });
    const quote = await quoteSwap(
      { inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate: 169_000_000n },
      jup.get,
    );
    expect(quote).toMatchObject({ mode: "ExactOut", spendMax: 170_568_341n, receiveMin: GAP });
    expect(jup.asked).toHaveLength(1);
    const q = jup.asked[0].searchParams;
    expect([q.get("inputMint"), q.get("amount"), q.get("swapMode"), q.get("slippageBps")]).toEqual([
      SOL,
      "12200000",
      "ExactOut",
      "100",
    ]);
    expect(q.get("outputMint")).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  });

  it("asks for a route without Raydium CLMM, whose thin SOL to USDC pools ran 2 to 16% under their quote", async () => {
    const jup = jupiter({ status: 200, body: solExactOut });
    await quoteSwap(
      { inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate: 169_000_000n },
      jup.get,
    );
    expect(jup.asked[0].searchParams.get("excludeDexes")).toBe("Raydium CLMM");
  });

  it("asks again with every route when none is found without Raydium CLMM", async () => {
    const jup = jupiter(
      { status: 400, body: noRoute },
      { status: 400, body: noRoute },
      { status: 200, body: solExactOut },
    );
    const quote = await quoteSwap(
      { inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate: 169_000_000n },
      jup.get,
    );
    expect(quote).toMatchObject({ mode: "ExactOut", spendMax: 170_568_341n, receiveMin: GAP });
    expect(jup.asked.map((u) => u.searchParams.get("excludeDexes"))).toEqual([
      "Raydium CLMM",
      "Raydium CLMM",
      null,
    ]);
  });

  it.each([
    ["moves the price over 5%", { priceImpactPct: "0.062" }],
    [
      "spends over 10% past CoinGecko's estimate",
      { otherAmountThreshold: "190000000", inAmount: "188118812" },
    ],
    ["spends more than the wallet holds", { otherAmountThreshold: "1100000000", inAmount: "1089108911" }],
  ])(
    "asks again with every route when the route without Raydium CLMM %s, for a token whose deep pool is there",
    async (_, worse) => {
      const jup = jupiter(
        { status: 200, body: { ...solExactOut, ...worse } },
        { status: 200, body: solExactOut },
      );
      const quote = await quoteSwap(
        { inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate: 169_000_000n },
        jup.get,
      );
      expect(quote).toMatchObject({ mode: "ExactOut", spendMax: 170_568_341n, receiveMin: GAP });
      expect(jup.asked[1].searchParams.get("excludeDexes")).toBeNull();
    },
  );

  it.each([
    [
      "finds nothing",
      [
        { status: 400, body: noRoute },
        { status: 400, body: noRoute },
      ],
    ],
    ["is turned away", [{ status: 429, body: {} }]],
  ])("keeps the reason of the route without Raydium CLMM when every route %s", async (_, after) => {
    const jup = jupiter({ status: 200, body: solExactOut }, ...after);
    await expect(
      quoteSwap({ inputMint: SOL, spendable: 170_000_000n, short: GAP, estimate: 169_000_000n }, jup.get),
    ).rejects.toThrow(new SwapShort(170_568_341n));
  });

  it.each([{ inAmount: "1" }, { otherAmountThreshold: "bad" }, { otherAmountThreshold: "1" }])(
    "rejects a mismatched exact-in fallback %o",
    async (change) => {
      const jup = jupiter(
        { status: 400, body: noRoute },
        { status: 200, body: { ...mihaoExactIn, inAmount: "2550280000", ...change } },
      );
      await expect(
        quoteSwap(
          { inputMint: MIHAO, spendable: 5_000_000_000n, short: GAP, estimate: 2_476_000_000n },
          jup.get,
        ),
      ).rejects.toThrow("Invalid payment quote");
    },
  );

  it("without an exact route, sells the estimate and 3% more, and keeps it when the least it pays covers the gap", async () => {
    const jup = jupiter(
      { status: 400, body: noRoute },
      { status: 200, body: { ...mihaoExactIn, inAmount: "2550280000" } },
    );
    const quote = await quoteSwap(
      { inputMint: MIHAO, spendable: 5_000_000_000n, short: GAP, estimate: 2_476_000_000n },
      jup.get,
    );
    expect(quote).toMatchObject({ mode: "ExactIn", spendMax: 2_550_280_000n, receiveMin: 12_385_101n });
    expect(jup.asked[1].searchParams.get("swapMode")).toBe("ExactIn");
    expect(jup.asked[1].searchParams.get("amount")).toBe("2550280000");
  });

  it("sells more when the least an exact-in sale pays falls short of the gap", async () => {
    const short = {
      ...mihaoExactIn,
      inAmount: "2550280000",
      outAmount: "12121212",
      otherAmountThreshold: "12000000",
    };
    const jup = jupiter(
      { status: 400, body: noRoute },
      { status: 200, body: short },
      { status: 200, body: { ...mihaoExactIn, inAmount: "2605748590" } },
    );
    const quote = await quoteSwap(
      { inputMint: MIHAO, spendable: 5_000_000_000n, short: GAP, estimate: 2_476_000_000n },
      jup.get,
    );
    expect(quote.receiveMin).toBe(12_385_101n);
    const second = BigInt(jup.asked[2].searchParams.get("amount") ?? "0");
    expect(second).toBeGreaterThan((2_550_280_000n * 1_016n) / 1_000n);
  });

  it("refuses a swap priced more than 10% under CoinGecko's on every route: 0.1706 SOL where 0.15 was estimated", async () => {
    const jup = jupiter({ status: 200, body: solExactOut }, { status: 200, body: solExactOut });
    await expect(
      quoteSwap({ inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate: 150_000_000n }, jup.get),
    ).rejects.toThrow(new SwapRefused("Swaps pay over 10% under CoinGecko's price now."));
    expect(jup.asked.map((u) => u.searchParams.get("excludeDexes"))).toEqual(["Raydium CLMM", null]);
  });

  it("takes a swap up to 10% over the estimate, and any swap when there is no estimate", async () => {
    const at = (estimate: bigint) =>
      quoteSwap(
        { inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate },
        jupiter({ status: 200, body: solExactOut }).get,
      );
    expect((await at(156_000_000n)).spendMax).toBe(170_568_341n);
    expect((await at(0n)).spendMax).toBe(170_568_341n);
  });

  it("refuses a swap that would spend more than the wallet can on every route", async () => {
    const jup = jupiter({ status: 200, body: solExactOut }, { status: 200, body: solExactOut });
    await expect(
      quoteSwap({ inputMint: SOL, spendable: 170_000_000n, short: GAP, estimate: 169_000_000n }, jup.get),
    ).rejects.toThrow(new SwapShort(170_568_341n));
    expect(jup.asked.map((u) => u.searchParams.get("excludeDexes"))).toEqual(["Raydium CLMM", null]);
  });

  it("refuses a sale that moves the price more than 5% on every route", async () => {
    const moves = { status: 200, body: { ...solExactOut, priceImpactPct: "0.062" } };
    const jup = jupiter(moves, moves);
    await expect(
      quoteSwap({ inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate: 169_000_000n }, jup.get),
    ).rejects.toThrow(new SwapRefused("Selling this much would move its price 6.2%: too much to pay with."));
    expect(jup.asked.map((u) => u.searchParams.get("excludeDexes"))).toEqual(["Raydium CLMM", null]);
  });

  it("never takes an exact-in sale whose least pays short of the gap, on either route", async () => {
    const asked: URL[] = [];
    // Every exact-in sale, whatever it sells, pays at least $12.00 of the $12.20 gap.
    const get = async (url: string) => {
      const u = new URL(url);
      asked.push(u);
      if (u.searchParams.get("swapMode") === "ExactOut") return { status: 400, body: noRoute };
      const inAmount = u.searchParams.get("amount");
      return {
        status: 200,
        body: { ...mihaoExactIn, inAmount, outAmount: "12121212", otherAmountThreshold: "12000000" },
      };
    };
    await expect(
      quoteSwap({ inputMint: MIHAO, spendable: 50_000_000_000n, short: GAP, estimate: 2_476_000_000n }, get),
    ).rejects.toThrow(new SwapRefused("No swap route to USDC now."));
    const avoided = asked.map(
      (u) => `${u.searchParams.get("swapMode")} ${u.searchParams.get("excludeDexes")}`,
    );
    expect(avoided).toEqual([
      "ExactOut Raydium CLMM",
      "ExactIn Raydium CLMM",
      "ExactIn Raydium CLMM",
      "ExactIn Raydium CLMM",
      "ExactOut null",
      "ExactIn null",
      "ExactIn null",
      "ExactIn null",
    ]);
  });

  it.each([429, 503])(
    "says the swap service is busy, never that no route exists, when Jupiter answers %s",
    async (status) => {
      const busy = { status, body: { error: "busy" } };
      for (const answers of [[busy], [{ status: 400, body: noRoute }, busy]]) {
        const jup = jupiter(...answers);
        await expect(
          quoteSwap(
            { inputMint: MIHAO, spendable: 5_000_000_000n, short: GAP, estimate: 2_476_000_000n },
            jup.get,
          ),
        ).rejects.toThrow(new SwapRefused("The swap service is busy. Try again in a moment."));
      }
    },
  );

  it("asks for no exact-in sale without an estimate of what the gap takes", async () => {
    const jup = jupiter({ status: 400, body: noRoute }, { status: 400, body: noRoute });
    await expect(
      quoteSwap({ inputMint: MIHAO, spendable: 5_000_000_000n, short: GAP, estimate: 0n }, jup.get),
    ).rejects.toThrow(new SwapRefused("No swap route to USDC now."));
    expect(jup.asked.map((u) => u.searchParams.get("swapMode"))).toEqual(["ExactOut", "ExactOut"]);
  });

  it("says so when no route exists either way, with or without Raydium CLMM", async () => {
    const none = { status: 400, body: noRoute };
    const jup = jupiter(none, none, none, none);
    await expect(
      quoteSwap(
        { inputMint: MIHAO, spendable: 5_000_000_000n, short: GAP, estimate: 2_476_000_000n },
        jup.get,
      ),
    ).rejects.toThrow(new SwapRefused("No swap route to USDC now."));
  });
});

describe("swapTransaction: Jupiter's transaction, checked before the wallet sees it", () => {
  const PLAYER = address("6YydC5XUZ4iNwYUmQBZ8nZBUvxNkJ5hRHDLQ4LDoSXdA");
  const OTHER = address("D9CEogjqcPzcpTqjXW3cZvGMBHAbGh1DFgUTBzm5zQZk");
  const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

  function transaction(payer: Address, alsoSigns?: Address): string {
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(payer, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash, lastValidBlockHeight: 9n },
          m,
        ),
      (m) =>
        appendTransactionMessageInstruction(
          {
            programAddress: MEMO,
            accounts: alsoSigns ? [{ address: alsoSigns, role: AccountRole.READONLY_SIGNER }] : [],
            data: new Uint8Array([1]),
          },
          m,
        ),
    );
    const bytes = getTransactionEncoder().encode(compileTransaction(message));
    return Buffer.from(bytes).toString("base64");
  }

  function poster(answer: { status: number; body: unknown }) {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    const post = async (url: string, body: unknown) => {
      sent.push({ url, body: body as Record<string, unknown> });
      return answer;
    };
    return { post, sent };
  }
  const quote = { mode: "ExactOut", spendMax: 1n, receiveMin: 1n, impact: 0, raw: solExactOut } as const;

  it("hands the wallet Jupiter's transaction when the Player alone signs it and pays its fee", async () => {
    const jup = poster({
      status: 200,
      body: { swapTransaction: transaction(PLAYER), lastValidBlockHeight: 345_000_123 },
    });
    const swap = await swapTransaction(quote, PLAYER, jup.post);
    expect(swap.lastValidBlockHeight).toBe(345_000_123n);
    expect(Buffer.from(swap.transaction).toString("base64")).toBe(transaction(PLAYER));
    expect(jup.sent[0].url).toBe("https://lite-api.jup.ag/swap/v1/swap");
    expect(jup.sent[0].body).toMatchObject({
      quoteResponse: solExactOut,
      userPublicKey: PLAYER,
      wrapAndUnwrapSol: true,
    });
  });

  it("refuses a transaction another wallet pays for", async () => {
    const jup = poster({
      status: 200,
      body: { swapTransaction: transaction(OTHER), lastValidBlockHeight: 1 },
    });
    await expect(swapTransaction(quote, PLAYER, jup.post)).rejects.toThrow(SwapRefused);
  });

  it("refuses a transaction someone else must also sign", async () => {
    const jup = poster({
      status: 200,
      body: { swapTransaction: transaction(PLAYER, OTHER), lastValidBlockHeight: 1 },
    });
    await expect(swapTransaction(quote, PLAYER, jup.post)).rejects.toThrow(SwapRefused);
  });

  it("says the swap can't be built when Jupiter refuses", async () => {
    const jup = poster({ status: 422, body: { error: "stale quote" } });
    await expect(swapTransaction(quote, PLAYER, jup.post)).rejects.toThrow(
      new SwapRefused("The swap could not be built. Pick the token again for a fresh quote."),
    );
  });
});

describe("quoteSwap with a route cap (ticket 113)", () => {
  it("asks Jupiter for routes over at most maxAccounts accounts, so the swap leaves room for the Repay", async () => {
    const jup = jupiter({ status: 200, body: solExactOut });
    await quoteSwap(
      { inputMint: SOL, spendable: 1_000_000_000n, short: GAP, estimate: 169_000_000n, maxAccounts: 30 },
      jup.get,
    );
    expect(jup.asked[0].searchParams.get("maxAccounts")).toBe("30");
  });
});

describe("swapInstructions: Jupiter's swap as instructions to put in front of the Repay", () => {
  const PLAYER = address("6YydC5X7HdL6rSEZ4SXD8cj3qTHL2QNtR51mYXRoSXdA");
  const quote = { mode: "ExactOut", spendMax: 1n, receiveMin: 1n, impact: 0, raw: solExactOut } as const;
  const poster = (body: unknown, status = 200) => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    return {
      sent,
      post: async (url: string, b: unknown) => {
        sent.push({ url, body: b as Record<string, unknown> });
        return { status, body };
      },
    };
  };

  it("gives the swap's instructions in order, its compute limit and price apart, and its lookup tables", async () => {
    const jup = poster(solInstructions);
    const swap = await swapInstructions(quote, PLAYER, jup.post);
    expect(jup.sent[0].url).toBe("https://lite-api.jup.ag/swap/v1/swap-instructions");
    expect(jup.sent[0].body).toMatchObject({
      userPublicKey: PLAYER,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
    });
    expect(swap.instructions.map((i) => i.programAddress.slice(0, 6))).toEqual([
      "111111",
      "Tokenk",
      "JUP6Lk",
      "Tokenk",
    ]);
    expect(swap.computeUnits).toBe(solInstructions.computeUnitLimit);
    expect(swap.unitPrice).toBeGreaterThan(0n);
    expect(swap.tables).toEqual(solInstructions.addressLookupTableAddresses);
  });

  it("refuses a swap that someone besides the Player must sign", async () => {
    const other = structuredClone(solInstructions);
    other.swapInstruction.accounts[1] = { ...other.swapInstruction.accounts[1], isSigner: true };
    await expect(swapInstructions(quote, PLAYER, poster(other).post)).rejects.toThrow(SwapRefused);
  });

  it("says the swap can't be built when Jupiter refuses", async () => {
    await expect(swapInstructions(quote, PLAYER, poster({ error: "stale" }, 422).post)).rejects.toThrow(
      new SwapRefused("The swap could not be built. Pick the token again for a fresh quote."),
    );
  });
});

describe("quoteBuy: the sale's USDC into the app's deposit token", () => {
  it("rejects a changed input or an impossible output threshold", async () => {
    for (const change of [
      { inAmount: "1" },
      { outAmount: "1" },
      { priceImpactPct: "NaN" },
      { inputMint: MIHAO },
      { outputMint: MIHAO },
      { swapMode: "ExactOut" },
      { routePlan: [] },
      { priceImpactPct: "-0.1" },
      { priceImpactPct: " " },
      { otherAmountThreshold: "0x8" },
      { otherAmountThreshold: "1" },
    ]) {
      const jup = jupiter({ status: 200, body: { ...usdcToSol, ...change } });
      await expect(quoteBuy({ outputMint: SOL, usdc: 31_000_000n }, jup.get)).rejects.toThrow(
        "Invalid sale quote",
      );
    }
  });
  it("sells exactly the sale's 31 USDC for SOL, and Ana gets at least the quote's threshold, 0.51999 SOL", async () => {
    const jup = jupiter({ status: 200, body: usdcToSol });
    const quote = await quoteBuy({ outputMint: SOL, usdc: 31_000_000n }, jup.get);
    expect(quote).toMatchObject({ mode: "ExactIn", spendMax: 31_000_000n, receiveMin: 519_993_574n });
    expect(quote.outAmount).toBe(BigInt(usdcToSol.outAmount));
    const q = jup.asked[0].searchParams;
    expect([
      q.get("inputMint"),
      q.get("outputMint"),
      q.get("amount"),
      q.get("swapMode"),
      q.get("slippageBps"),
    ]).toEqual(["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", SOL, "31000000", "ExactIn", "100"]);
  });

  it("refuses a swap that would move the token's price past 5%", async () => {
    const jup = jupiter({ status: 200, body: { ...usdcToSol, priceImpactPct: "0.061" } });
    await expect(quoteBuy({ outputMint: SOL, usdc: 31_000_000n }, jup.get)).rejects.toThrow(
      new SwapRefused("Buying this much would move its price 6.1%: too much to swap into."),
    );
  });

  it("says the swap service is busy on a 429, and that no route buys it on a refused quote", async () => {
    await expect(
      quoteBuy({ outputMint: SOL, usdc: 31_000_000n }, jupiter({ status: 429, body: {} }).get),
    ).rejects.toThrow("The swap service is busy. Try again in a moment.");
    await expect(
      quoteBuy({ outputMint: MIHAO, usdc: 31_000_000n }, jupiter({ status: 400, body: noRoute }).get),
    ).rejects.toThrow("No swap route can buy it with USDC right now.");
  });
});
