import {
  getJoinSplitInstructionDataDecoder,
  identifyKasorInstruction,
  KASOR_PROGRAM_ADDRESS,
  KasorInstruction,
} from "@kasor/sdk";
import {
  type Address,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  SolanaError,
} from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmationUnknown, NotSent, TransactionExpired } from "@/lib/chain";
import { newDataClient } from "@/lib/data/client";
import { MoveUnsure, moveSplitWithWallet } from "@/lib/packSplit/client";
import { waitingFor, waitingMatch } from "@/lib/packSplit/offer";
import { forgetSeat } from "@/lib/packSplit/paidSeat";
import type { SplitSummary } from "@/lib/packSplit/types";
import { ON_CHAIN_FAILURE, SendMaybeLanded } from "@/lib/rpcRetry";

const sent = vi.hoisted(() => ({ error: undefined as Error | undefined }));
// Solana saw nothing of a payment whose time ran out.
vi.mock("@kasor/sdk", async (original) => ({
  ...(await original<typeof import("@kasor/sdk")>()),
  rpcAttemptChain: () => ({ status: async () => undefined, blockHeight: async () => 101n }),
}));
vi.mock("../src/lib/chain", async (original) => ({
  ...(await original<typeof import("../src/lib/chain")>()),
  rpc: {
    getLatestBlockhash: () => ({
      send: async () => ({
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 100n },
      }),
    }),
  },
  sendAndConfirm: async () => {
    if (sent.error) throw sent.error;
    return "moved";
  },
  transactionSignature: () => "moved",
}));

const key = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const [ANA, BEN, CARLA, BONK, WIF, HERS, HIS] = [6, 7, 8, 40, 41, 50, 51].map(key);
const NOW = Math.floor(Date.now() / 1000);

/** A Split on "How rare is it?": Common costs $12.43 and Rare $37.57. */
function rarity(address: Address, mint: string, holders: (string | undefined)[], over = {}): SplitSummary {
  return {
    address,
    id: "1",
    state: "Open",
    machine: "pokemon_50",
    question: "rarity",
    title: "How rare is it?",
    context: { network: "devnet", mint, page: "", revision: 0, source: "button" },
    answers: [
      { label: "Common: 1+ copies", price: "12430000", holder: holders[0], refunded: false },
      { label: "Rare: no count", price: "37570000", holder: holders[1], refunded: false },
    ],
    joinDeadline: NOW + 1_700,
    buyDeadline: 0,
    decideDeadline: 0,
    ...over,
  };
}
const hers = (over = {}) => rarity(HERS, BONK, [ANA, undefined], over);
const his = (over = {}) => rarity(HIS, WIF, [undefined, BEN], over);
const priced = (split: SplitSummary, answer: number, price: string) => ({
  answers: split.answers.map((a, i) => (i === answer ? { ...a, price } : a)),
});

afterEach(() => {
  sent.error = undefined;
  forgetSeat(BEN);
  vi.unstubAllGlobals();
});

describe("two Players who each opened a Split", () => {
  it("are each offered the other's, for the Answer they hold", () => {
    expect(waitingMatch(his(), BEN, [hers(), his()], NOW)).toEqual({ split: hers(), answer: 1 });
    expect(waitingMatch(hers(), ANA, [hers(), his()], NOW)).toEqual({ split: his(), answer: 0 });
  });

  it("are offered it for the same price or less, never for more", () => {
    const cheaper = hers(priced(hers(), 1, "37000000"));
    const dearer = hers(priced(hers(), 1, "37570001"));
    expect(waitingMatch(his(), BEN, [cheaper], NOW)?.split).toEqual(cheaper);
    expect(waitingMatch(his(), BEN, [dearer], NOW)).toBeUndefined();
  });

  it.each([
    ["the Answer is taken there", hers({ answers: rarity(HERS, BONK, [undefined, CARLA]).answers })],
    [
      "the Answer covers other copies there",
      hers({
        answers: hers().answers.map((a, i) => (i === 1 ? { ...a, label: "Rare: under 75 copies" } : a)),
      }),
    ],
    ["it asks another question", hers({ question: "types" })],
    ["it is for another Pack", hers({ machine: "pokemon_25" })],
    ["it is on another network", hers({ context: { ...hers().context, network: "mainnet" } })],
    ["it is about to run out", hers({ joinDeadline: NOW + 30 })],
    ["it is no longer open", hers({ state: "Cancelled" })],
  ])("are not when %s", (_, other) => {
    expect(waitingMatch(his(), BEN, [other], NOW)).toBeUndefined();
  });

  it("are never taken to one that runs out over five minutes sooner than theirs", () => {
    const ending = (secs: number) => [hers({ joinDeadline: his().joinDeadline - secs })];
    expect(waitingMatch(his(), BEN, ending(300), NOW)).toBeDefined();
    expect(waitingMatch(his(), BEN, ending(301), NOW)).toBeUndefined();
  });

  it("are not once somebody joined, nor is a visitor or a Player in no Split of theirs", () => {
    const joined = rarity(HIS, WIF, [CARLA, BEN]);
    expect(waitingMatch(joined, BEN, [hers()], NOW)).toBeUndefined();
    expect(waitingMatch(his(), CARLA, [hers()], NOW)).toBeUndefined();
    expect(waitingMatch(his(), undefined, [hers()], NOW)).toBeUndefined();
  });
});

it("finds the Split to join at the press by the Answer's own words and price", () => {
  const wanted = {
    machine: "pokemon_50",
    question: "rarity",
    label: "Rare: no count",
    price: "37570000",
  } as const;
  const look = { network: "devnet", me: BEN, now: NOW } as const;
  expect(waitingFor(wanted, [hers()], look)).toEqual({ split: hers(), answer: 1 });
  expect(waitingFor(wanted, [], look)).toBeUndefined();
  expect(waitingFor(wanted, [rarity(HERS, BONK, [BEN, undefined])], look)).toBeUndefined();
});

describe("moving to the other Split", () => {
  function world(onChain: SplitSummary[]) {
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json({ split: onChain.find((s) => url.endsWith(s.address)) }),
    );
    const signTransaction = vi.fn(async (bytes: Uint8Array) => bytes);
    const move = () =>
      moveSplitWithWallet(
        { name: "Demo", address: BEN, signTransaction } as never,
        his(),
        { split: hers(), answer: 1 },
        { client: newDataClient(), token: WIF },
      );
    return { signTransaction, move };
  }

  it("asks for one approval: the cancel, the same Answer in the other Split, and the Player's own token", async () => {
    const { signTransaction, move } = world([hers(), his()]);
    await expect(move()).resolves.toBe("moved");
    expect(signTransaction).toHaveBeenCalledTimes(1);
    const tx = getTransactionDecoder().decode(signTransaction.mock.calls[0][0]);
    const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    if (message.version !== 0) throw Error("Expected a v0 transaction");
    const at = (i: number, n: number) =>
      message.staticAccounts[message.instructions[i].accountIndices?.[n] ?? -1];
    const [cancel, join, memo, ...rest] = message.instructions;
    expect(rest).toEqual([]);
    for (const { programAddressIndex } of [cancel, join])
      expect(message.staticAccounts[programAddressIndex]).toBe(KASOR_PROGRAM_ADDRESS);
    expect(identifyKasorInstruction(cancel.data as Uint8Array)).toBe(KasorInstruction.CancelSplit);
    expect(at(0, 2)).toBe(HIS);
    expect(at(1, 3)).toBe(HERS);
    expect(getJoinSplitInstructionDataDecoder().decode(join.data as Uint8Array)).toMatchObject({
      answer: 1,
      price: 37_570_000n,
    });
    expect(Buffer.from(memo.data ?? []).toString()).toBe(`kasor:split-seat:${HERS}:1:${WIF}`);
    expect(tx.messageBytes.length + 65).toBeLessThanOrEqual(1_232);
  });

  it.each([
    [
      "the chain refuses it, as when the other Player's press landed first",
      new SolanaError(SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, {} as never),
      "Nothing was moved.",
    ],
    ["it fails on the chain", new Error(ON_CHAIN_FAILURE), "Nothing was moved."],
    ["the approval came too late", new TransactionExpired(), "The approval took too long"],
    ["it was never sent", new NotSent(new Error("The network is busy")), "The network is busy"],
  ])("says what is certain when %s", async (_, error, words) => {
    sent.error = error;
    const refused = world([hers(), his()]).move();
    await expect(refused).rejects.toThrow(words);
    await expect(refused).rejects.not.toBeInstanceOf(MoveUnsure);
  });

  it.each([
    [
      "the network's answer is an error page",
      new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
        statusCode: 502,
        message: "Bad gateway",
        headers: new Headers(),
      }),
    ],
    ["the connection is lost", new SendMaybeLanded()],
    ["its result cannot be read", new ConfirmationUnknown("unread")],
  ])("never says nothing was moved when %s", async (_, error) => {
    sent.error = error;
    await expect(world([hers(), his()]).move()).rejects.toBeInstanceOf(MoveUnsure);
  });

  it.each([
    ["somebody joined the Player's own Split", [hers(), rarity(HIS, WIF, [CARLA, BEN])]],
    ["the other seat was taken", [rarity(HERS, BONK, [ANA, CARLA], { state: "Full" }), his()]],
    ["the other Player left", [hers({ state: "Cancelled" }), his()]],
    ["the other seat now costs more", [hers(priced(hers(), 1, "40000000")), his()]],
  ])("asks for nothing when %s meanwhile", async (_, onChain) => {
    const { signTransaction, move } = world(onChain);
    await expect(move()).rejects.toThrow("Nothing was moved.");
    expect(signTransaction).not.toHaveBeenCalled();
  });
});
