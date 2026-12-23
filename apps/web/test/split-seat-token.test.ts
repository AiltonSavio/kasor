import { createHash } from "node:crypto";
import {
  COLLECTOR_CRYPT_CORE_COLLECTION,
  getConfigDecoder,
  getConfigEncoder,
  getJoinSplitInstructionDataEncoder,
  getPackSplitDecoder,
  getPackSplitEncoder,
  getPackSplitSize,
  KASOR_PROGRAM_ADDRESS,
  SplitState,
} from "@kasor/sdk";
import {
  type Address,
  createKeyPairSignerFromPrivateKeyBytes,
  getAddressDecoder,
  getBase58Decoder,
  type ReadonlyUint8Array,
} from "@solana/kit";
import { expect, it } from "vitest";
import { MEMO_PROGRAM } from "@/lib/composedPayment";
import { seatMemo, seatToken, viewerToken } from "@/lib/packSplit/seatToken";
import type { Pack } from "@/lib/packs";
import { type SplitChainOptions, splitChain } from "@/server/packSplit/chain";
import { openSplit, type SplitRecord } from "@/server/packSplit/open";
import type { StockValues } from "@/server/packSplit/pricing";
import { splitScore } from "@/server/packSplit/score";
import { toSummary } from "@/server/packSplit/summaries";
import stock from "./fixtures/pack-split-eipokemon-50-stock.json";

const key = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const [ANA, BEN, CARLA, BONK, WIF, JUNK] = [6, 7, 8, 40, 41, 42].map(key);
const context = { network: "devnet", mint: BONK, page: "", revision: 0, source: "page" } as const;

type Ix = { programId: string; accounts?: string[]; data?: string; parsed?: unknown };
const joinBy = (player: Address, split: Address, answer = 1): Ix => ({
  programId: KASOR_PROGRAM_ADDRESS,
  accounts: [player, key(11), key(12), split, key(14), key(15), key(3), key(16)],
  data: getBase58Decoder().decode(getJoinSplitInstructionDataEncoder().encode({ answer, price: 1n })),
});
const memoOf = (split: Address, mint: string, answer = 1): Ix => ({
  programId: MEMO_PROGRAM,
  parsed: seatMemo({ split, answer, mint }),
});

/** Ana opened a Split on BONK's page and Ben holds its other Answer; `history` is what the Split's account was in. */
async function world() {
  const server = await createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(1));
  let record: SplitRecord | undefined;
  const opened = await openSplit(
    { player: ANA, machine: "eipokemon_50", question: "types", answer: 0 },
    {
      server,
      usdcMint: key(3),
      packs: async () => [{ ...stock.pack, price: 50, buybackPct: 100 } as unknown as Pack],
      handoverShare: () => 1,
      stock: () => stock.stock as unknown as StockValues,
      staleStock: () => {},
      pulls: async () => undefined,
      splitConfig: async () => ({ nextSplitId: 4n, maxPot: 250_000_000n, paused: false }),
      blockhash: async () => ({ blockhash: key(9) as never, lastValidBlockHeight: 100n }),
      putRecord: async (r) => {
        record = r;
      },
    },
    { context, balance: 100_000_000n, current: () => true },
  );
  if (!opened.ok || !record) throw new Error("the Split was not opened");
  const kept = record;
  const split = opened.split as Address;
  const empty = getPackSplitDecoder().decode(new Uint8Array(getPackSplitSize()));
  const state = getPackSplitEncoder().encode({
    ...empty,
    splitId: 4n,
    opener: ANA,
    state: SplitState.Paid,
    question: Buffer.from(kept.question, "hex"),
    machine: createHash("sha256").update(kept.machine).digest(),
    answerCount: 2,
    answers: empty.answers.map((a, i) => (i < 2 ? { ...a, holder: [ANA, BEN][i] } : a)),
  });
  const settings = getConfigEncoder().encode(getConfigDecoder().decode(new Uint8Array(1024)));
  const account = (data: ReadonlyUint8Array) => ({
    data: [Buffer.from(data).toString("base64"), "base64"],
    owner: KASOR_PROGRAM_ADDRESS,
  });
  const history: { signature: string; err?: unknown; instructions?: Ix[]; inner?: Ix[] }[] = [];
  const asked: string[] = [];
  const net = { down: false, tokens: [BONK, WIF] as string[], refused: "" };
  const reply = (value: () => unknown) => ({
    send: async () => {
      if (net.down) throw new Error("429");
      return value();
    },
  });
  const rpc = {
    getProgramAccounts: () => ({ send: async () => [{ pubkey: split, account: account(state) }] }),
    getAccountInfo: () => ({ send: async () => ({ value: account(settings) }) }),
    // The newest first, a thousand at most, as the network answers.
    getSignaturesForAddress: (_: Address, { before }: { before?: string } = {}) =>
      reply(() => {
        const newest = [...history].reverse();
        const start = before ? newest.findIndex((h) => h.signature === before) + 1 : 0;
        return newest.slice(start, start + 1_000).map(({ signature, err = null }) => ({ signature, err }));
      }),
    getTransaction: (signature: string) =>
      reply(() => {
        asked.push(signature);
        if (signature === net.refused) throw new Error("429");
        const tx = history.find((h) => h.signature === signature);
        if (!tx?.instructions) return null;
        return {
          meta: { err: null, innerInstructions: tx.inner ? [{ index: 0, instructions: tx.inner }] : [] },
          transaction: { message: { instructions: tx.instructions } },
        };
      }),
  } as unknown as SplitChainOptions["rpc"];
  const chain = splitChain({
    rpc,
    rpcUrl: "https://example.invalid",
    server,
    lookupTable: key(4),
    collection: COLLECTOR_CRYPT_CORE_COLLECTION,
    records: { byQuestion: (q) => (q === kept.question ? kept : undefined) },
    isToken: async (mint) => net.tokens.includes(mint),
  });
  const read = async () => (await chain.splits())[0];
  const tokens = async () => {
    const view = await read();
    return view.answers.map((_, i) => seatToken(view, i));
  };
  return { split, history, asked, net, read, tokens };
}

it("reads the token each Player signed for, and the opener's from the page", async () => {
  const w = await world();
  w.history.push({ signature: "open", instructions: [] });
  w.history.push({ signature: "join", instructions: [memoOf(w.split, WIF), joinBy(BEN, w.split)] });
  expect(await w.tokens()).toEqual([BONK, WIF]);
  const asked = w.asked.length;
  expect(await w.tokens()).toEqual([BONK, WIF]);
  expect(w.asked).toHaveLength(asked);
});

it("counts a Seat with no token recorded for the page the Split was opened from", async () => {
  const w = await world();
  w.history.push({ signature: "join", instructions: [joinBy(BEN, w.split)] });
  expect(await w.tokens()).toEqual([BONK, BONK]);
});

it("refuses a token another person names for a Player", async () => {
  const w = await world();
  // Carla's own transactions name Ben's Seat, before and after he takes it; none holds his join.
  w.history.push({ signature: "before", instructions: [memoOf(w.split, WIF)] });
  w.history.push({ signature: "join", instructions: [joinBy(BEN, w.split)] });
  w.history.push({ signature: "after", instructions: [memoOf(w.split, WIF)] });
  w.history.push({ signature: "hers", instructions: [memoOf(w.split, WIF), joinBy(CARLA, w.split)] });
  expect(await w.tokens()).toEqual([BONK, BONK]);
});

it("takes no token from a memo for another Split or Answer, from two memos, or from one that is not a token", async () => {
  for (const memos of [
    () => [memoOf(key(77), WIF)],
    (split: Address) => [memoOf(split, WIF, 0)],
    (split: Address) => [memoOf(split, WIF), memoOf(split, BONK)],
    (split: Address) => [memoOf(split, JUNK)],
    (split: Address) => [memoOf(split, "not an address")],
  ]) {
    const w = await world();
    w.history.push({ signature: "join", instructions: [...memos(w.split), joinBy(BEN, w.split)] });
    expect(await w.tokens()).toEqual([BONK, BONK]);
  }
});

it("does not credit the opener while a Seat's token cannot be read, and reads it once it can", async () => {
  const w = await world();
  w.net.down = true;
  let view = await w.read();
  expect(view.answers[1]).toMatchObject({ holder: BEN, tokenUnread: true });
  expect(seatToken(view, 1)).toBeUndefined();
  const decided = {
    answer: 1,
    card: { address: key(50) },
    deliverySignature: "delivery",
    handover: "handover",
    value: { cents: 100 } as never,
  };
  expect(splitScore({ ...view, memo: "cc-1:open" }, decided)).toEqual({ unscored: "seat-token-unread" });
  w.net.down = false;
  // The Seat is on the account before its transaction can be read.
  w.history.push({ signature: "join" });
  expect((await w.read()).answers[1].tokenUnread).toBe(true);
  w.history[0].instructions = [memoOf(w.split, WIF), joinBy(BEN, w.split)];
  view = await w.read();
  expect(view.answers[1]).toMatchObject({ token: WIF });
  expect(view.answers[1].tokenUnread).toBeUndefined();
  expect(splitScore({ ...view, memo: "cc-1:open" }, decided)).toMatchObject({
    scored: { mint: WIF, winner: BEN },
  });
  expect(toSummary(view).answers[1]).toMatchObject({ holder: BEN, token: WIF });
});

it("keeps the token it read when another of the Split's transactions cannot be read", async () => {
  const w = await world();
  w.history.push({ signature: "join", instructions: [memoOf(w.split, WIF), joinBy(BEN, w.split)] });
  w.history.push({ signature: "refused", instructions: [] });
  w.net.refused = "refused";
  expect(await w.tokens()).toEqual([BONK, WIF]);
});

const noise = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({ signature: `${name}-${i}`, instructions: [] }));

it("reads a join at the first look, however many transactions others sent the Split before it", async () => {
  const w = await world();
  w.history.push(...noise("spam", 600));
  w.history.push({ signature: "join", instructions: [memoOf(w.split, WIF), joinBy(BEN, w.split)] });
  expect(await w.tokens()).toEqual([BONK, WIF]);
});

it("reads a join at the first look, under more than a page of later transactions", async () => {
  const w = await world();
  w.history.push({ signature: "join", instructions: [memoOf(w.split, WIF), joinBy(BEN, w.split)] });
  w.history.push(...noise("spam", 1_500));
  expect(await w.tokens()).toEqual([BONK, WIF]);
});

it("finds a join another program made, and looks past failed and unrelated transactions", async () => {
  const w = await world();
  w.history.push({
    signature: "failed",
    err: "x",
    instructions: [memoOf(w.split, WIF), joinBy(BEN, w.split)],
  });
  for (let i = 0; i < 30; i++) w.history.push({ signature: `spam-${i}`, instructions: [] });
  w.history.push({ signature: "join", instructions: [], inner: [joinBy(BEN, w.split)] });
  for (let i = 0; i < 3 && (await w.read()).answers[1].tokenUnread; i++);
  expect(await w.tokens()).toEqual([BONK, BONK]);
  expect(w.asked).not.toContain("failed");
});

it("shows a viewer their Seat's token, else the one they came from, else the opener's", () => {
  const split = {
    context,
    answers: [{ holder: ANA }, { holder: BEN, token: WIF }, { holder: CARLA, tokenUnread: true }],
  };
  expect(viewerToken(split, ANA, WIF)).toBe(BONK);
  expect(viewerToken(split, BEN)).toBe(WIF);
  expect(viewerToken(split, CARLA, WIF)).toBe(WIF);
  expect(viewerToken(split, CARLA)).toBeUndefined();
  expect(viewerToken(split, key(60))).toBe(BONK);
  expect(viewerToken(split, undefined, WIF)).toBe(WIF);
});
