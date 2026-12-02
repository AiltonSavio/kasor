import { describe, expect, it, vi } from "vitest";
import { previewQuote, typedUsdc } from "../src/lib/walletPreview";
import recorded from "./fixtures/wallet-preview/quote.json";

it("reads a live exact-in quote without asking for a transaction or sending a wallet address", async () => {
  const read = vi.fn(async () => Response.json(recorded));
  const quote = await previewQuote(
    { mint: recorded.inputMint, amount: recorded.inAmount, spend: "2500000000" },
    new AbortController().signal,
    read,
  );
  expect(read).toHaveBeenCalledTimes(1);
  const [url, init] = read.mock.calls[0] as unknown as [URL, RequestInit];
  expect(url.origin + url.pathname).toBe("https://lite-api.jup.ag/swap/v1/quote");
  expect(init.method).toBe("GET");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    inputMint: recorded.inputMint,
    outputMint: recorded.outputMint,
    amount: "2550754431",
    swapMode: "ExactIn",
    slippageBps: "100",
  });
  expect(quote).toEqual({ spend: "2550754431", expected: "12510203", minimum: "12385101" });
});

it.each([
  ["another input mint", { inputMint: recorded.outputMint }],
  ["a different spend", { inAmount: "1" }],
  ["an exact-out quote", { swapMode: "ExactOut" }],
  ["a looser limit", { slippageBps: 300 }],
  ["a minimum above the expected amount", { otherAmountThreshold: "9999999999" }],
])("refuses %s", async (_, change) => {
  await expect(
    previewQuote(
      { mint: recorded.inputMint, amount: recorded.inAmount, spend: "2500000000" },
      new AbortController().signal,
      async () => Response.json({ ...recorded, ...change }),
    ),
  ).rejects.toThrow();
});

describe("the Custom amount as it is typed", () => {
  it.each([
    ["20.20", "20.20"],
    ["1234.5", "1,234.5"],
    ["1234567", "1,234,567"],
    ["1,2345", "12,345"],
    [".5", "0.5"],
    ["0007", "7"],
    ["12.3456789", "12.345678"],
    ["1.2.3", "1.23"],
    ["$ 25 usdc", "25"],
    ["abc", ""],
    ["100.", "100."],
  ])("%s becomes %s", (typed, shown) => {
    expect(typedUsdc(typed)).toBe(shown);
  });
});
