import { afterEach, describe, expect, it, vi } from "vitest";
import { newDataClient } from "../src/lib/data/client";
import { ANSWERS_CHANGED, prepareOpenSplit } from "../src/lib/packSplit/client";

const wallet = { name: "Demo", address: "11111111111111111111111111111111" } as never;
const RARITY = [
  "Common: 7,500+ copies",
  "Uncommon: 2,000 to 7,499 copies",
  "Scarce: 300 to 1,999 copies",
  "Rare: under 300 copies or no count",
];

function serverSigns(answers: string[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        ok: true,
        transaction: "dHg=",
        lastValidBlockHeight: "200",
        split: "S",
        answers,
        prices: answers.map(() => "12500000"),
      }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("opening a split the Player chose from the price list", () => {
  it("prepares the open when the answer still reads as the Player saw it", async () => {
    serverSigns(RARITY);
    const input = { machine: "eipokemon_50", question: "rarity", answer: 1, label: RARITY[1] } as const;
    expect((await prepareOpenSplit(wallet, input)).price).toBe(12_500_000n);
  });

  it("refuses to sign when the stock was read again and the same place now means other copies", async () => {
    serverSigns([
      "Common: 5,000+ copies",
      "Uncommon: 750 to 4,999 copies",
      "Scarce: 75 to 749 copies",
      "Rare: under 75 copies or no count",
    ]);
    const input = { machine: "eipokemon_50", question: "rarity", answer: 1, label: RARITY[1] } as const;
    await expect(prepareOpenSplit(wallet, input)).rejects.toThrow(ANSWERS_CHANGED);
  });
});

it("sends the exact page revision and stops before signing a repriced seat", async () => {
  serverSigns(RARITY);
  const context = {
    mint: "11111111111111111111111111111111",
    page: "a".repeat(32),
    network: "devnet",
    revision: 4,
    source: "page",
  } as const;
  await expect(
    prepareOpenSplit(wallet, {
      context,
      price: "10000000",
      machine: "eipokemon_50",
      question: "rarity",
      answer: 1,
    }),
  ).rejects.toThrow("price");
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)).context).toEqual(context);
});

it("a shared token seat taken during review is never sent to the wallet", async () => {
  const { gradeSplit } = await import("./fixtures/pack-split");
  const { joinSplitWithWallet } = await import("../src/lib/packSplit/client");
  const context = {
    mint: "11111111111111111111111111111111",
    page: "a".repeat(32),
    network: "devnet",
    revision: 4,
    source: "page",
  } as const;
  const split = gradeSplit({ context, joinDeadline: Math.floor(Date.now() / 1000) + 300 });
  const signTransaction = vi.fn();
  vi.stubGlobal("fetch", async () =>
    Response.json({ split: { ...split, answers: split.answers.map((a) => ({ ...a, holder: "Ben" })) } }),
  );
  await expect(
    joinSplitWithWallet({ address: context.mint, signTransaction } as never, split, 2, {
      client: newDataClient(),
    }),
  ).rejects.toThrow("seat changed");
  expect(signTransaction).not.toHaveBeenCalled();
});

vi.mock("../src/lib/chain", () => ({
  usdcBalance: async () => 2830000n,
  rpc: {
    getLatestBlockhash: () => ({
      send: async () => ({
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 100n },
      }),
    }),
  },
  sendAndConfirm: async () => "joined",
}));

it("joins an invitation at its locked price without asking to open or checking today's page", async () => {
  const { gradeSplit, BEN } = await import("./fixtures/pack-split");
  const { joinSplitWithWallet } = await import("../src/lib/packSplit/client");
  const { address, getTransactionDecoder, getCompiledTransactionMessageDecoder } = await import(
    "@solana/kit"
  );
  const { getJoinSplitInstructionDataDecoder } = await import("@kasor/sdk");
  const context = {
    network: "devnet",
    mint: BEN,
    page: "a".repeat(32),
    revision: 1,
    source: "page",
  } as const;
  const split = gradeSplit({ address: BEN, context, joinDeadline: Math.floor(Date.now() / 1000) + 300 });
  const reads: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    reads.push(url);
    return Response.json({ split });
  });
  const player = {
    name: "Demo",
    address: address("11111111111111111111111111111111"),
    signTransaction: vi.fn(async (bytes: Uint8Array) => bytes),
  };
  await expect(joinSplitWithWallet(player, split, 2, { client: newDataClient() })).resolves.toBe("joined");
  expect(reads).toEqual([`/api/split/${split.address}`]);
  const tx = getTransactionDecoder().decode(player.signTransaction.mock.calls[0][0]);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version !== 0) throw Error("Expected a v0 seat transaction");
  expect(
    getJoinSplitInstructionDataDecoder().decode(message.instructions[0].data ?? new Uint8Array()),
  ).toMatchObject({ price: 2830000n, answer: 2 });
});
