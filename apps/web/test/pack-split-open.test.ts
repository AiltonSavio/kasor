import { createHash } from "node:crypto";
import {
  getOpenSplitInstructionDataDecoder,
  KASOR_PROGRAM_ADDRESS,
  OPEN_SPLIT_DISCRIMINATOR,
} from "@kasor/sdk";
import {
  address,
  type Blockhash,
  generateKeyPairSigner,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type KeyPairSigner,
  signBytes,
} from "@solana/kit";
import { beforeAll, describe, expect, it } from "vitest";
import type { Pack } from "../src/lib/packs";
import { cardFacts } from "../src/server/packSplit/answers";
import {
  type OpenSplitDeps,
  offeredQuestions,
  openSplit,
  recordMatches,
  type SplitRecord,
} from "../src/server/packSplit/open";
import fixture from "./fixtures/pack-split-pulls.json";

const USDC = 1_000_000n;
const PLAYER = address("9mNBH5HtEwuvH4AnJuneJmDaaF81hdSL2caqFqJmF1eZ");
const pulls = fixture.pulls.map((p) => cardFacts(p.attributes));

const POKEMON_50 = {
  code: "pokemon_50",
  price: 50,
  buybackPct: 85,
  tiers: [
    { key: "common", odds: 0.8, from: 30, to: 60, stock: 10 },
    { key: "uncommon", odds: 0.15, from: 60, to: 110, stock: 10 },
    { key: "rare", odds: 0.04, from: 110, to: 250, stock: 10 },
    { key: "epic", odds: 0.01, from: 250, to: 5001, stock: 10 },
  ],
} as unknown as Pack;

/** Devnet's eionepiece_25 on 2026-12-04: a partner pack, whose pulls Collector Crypt's feed does not publish. */
const ONE_PIECE_25 = {
  code: "eionepiece_25",
  price: 25,
  buybackPct: 100,
  ev: 25.059168971723285,
  tiers: [
    { key: "common", odds: 0.75, from: 12.5, to: 25, stock: 267 },
    { key: "uncommon", odds: 0.2, from: 25, to: 50, stock: 64 },
    { key: "rare", odds: 0.04, from: 50, to: 125, stock: 93 },
    { key: "epic", odds: 0.01, from: 125, to: 2501, stock: 793 },
  ],
} as unknown as Pack;
const ONE_PIECE_25_STOCK = {
  date: "2026-12-04",
  tiers: [
    { n: 267, from: 12.5, meanCents: 1855 },
    { n: 64, from: 25, meanCents: 3344 },
    { n: 93, from: 50, meanCents: 5182 },
    { n: 793, from: 125, meanCents: 23825 },
  ],
};

let server: KeyPairSigner;
beforeAll(async () => {
  server = await generateKeyPairSigner();
});

function deps(over: Partial<OpenSplitDeps> = {}) {
  const records: SplitRecord[] = [];
  const d: OpenSplitDeps = {
    server,
    usdcMint: address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr"),
    packs: async () => [POKEMON_50, ONE_PIECE_25],
    handoverShare: () => 1,
    stock: (code) => (code === "eionepiece_25" ? ONE_PIECE_25_STOCK : undefined),
    staleStock: () => undefined,
    pulls: async (code) => (code === "pokemon_50" ? { cards: pulls, snapshot: "snap-1" } : undefined),
    splitConfig: async () => ({ nextSplitId: 4n, maxPot: 250n * USDC, paused: false }),
    blockhash: async () => ({
      blockhash: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" as Blockhash,
      lastValidBlockHeight: 100n,
    }),
    putRecord: async (r) => {
      records.push(r);
    },
    ...over,
  };
  return { d, records };
}

async function signedOpen(transaction: string) {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(transaction));
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (!("instructions" in message)) throw new Error("not a v0 message");
  const ix = message.instructions.find(
    (i) => message.staticAccounts[i.programAddressIndex] === KASOR_PROGRAM_ADDRESS,
  );
  if (!ix?.data) throw new Error("no open_split instruction");
  const expected = await signBytes(server.keyPair.privateKey, tx.messageBytes);
  return {
    data: getOpenSplitInstructionDataDecoder().decode(ix.data),
    discriminator: Array.from(ix.data.slice(0, 8)),
    serverSigned: Buffer.from(tx.signatures[server.address] ?? []).equals(Buffer.from(expected)),
    playerSigned: tx.signatures[PLAYER] !== null,
  };
}

describe("opening a split", () => {
  it("signs the server's own prices for the machine and question, leaving the Player to sign", async () => {
    const { d, records } = deps();
    const reply = await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 1 }, d);
    if (!reply.ok) throw new Error(reply.message);
    expect(reply.answers).toEqual(["Gen 1 Pokémon", "Anything else"]);
    expect(reply.prices).toEqual(["36230000", "13770000"]);
    expect(reply.splitId).toBe("4");

    const signed = await signedOpen(reply.transaction);
    expect(signed.discriminator).toEqual(Array.from(OPEN_SPLIT_DISCRIMINATOR));
    expect(signed.serverSigned).toBe(true);
    expect(signed.playerSigned).toBe(false);
    expect(signed.data.splitId).toBe(4n);
    expect(signed.data.prices).toEqual([36_230_000n, 13_770_000n]);
    expect(signed.data.answer).toBe(1);
    expect(signed.data.buybackBps).toBe(8_500);
    expect(signed.data.questionKind).toBe(0);
    expect(Buffer.from(signed.data.machine).toString("hex")).toBe(
      "6e63ba9dc59e40c27cb7435d3e9769d0ce654bba503e80ac7ba03dc965d87485",
    );
    expect(records).toEqual([
      {
        splitId: "4",
        split: reply.split,
        question: Buffer.from(signed.data.question).toString("hex"),
        machine: "pokemon_50",
        questionId: "gen1",
        rules: "pack-split-answers-v3",
        snapshot: "snap-1",
        prices: ["36230000", "13770000"],
      },
    ]);
  });

  it("trusts a record only for the split it was signed for, as the chain's hashes show", async () => {
    const { d, records } = deps();
    const reply = await openSplit({ player: PLAYER, machine: "pokemon_50", question: "grade", answer: 0 }, d);
    if (!reply.ok) throw new Error(reply.message);
    const { data } = await signedOpen(reply.transaction);
    const onChain = {
      splitId: data.splitId,
      opener: PLAYER,
      machine: data.machine,
      question: data.question,
      questionKind: data.questionKind,
    };
    const [record] = records;
    expect(recordMatches(record, onChain)).toBe(true);
    expect(recordMatches({ ...record, questionId: "tier" }, onChain)).toBe(false);
    expect(recordMatches({ ...record, questionId: "rookie" as "tier" }, onChain)).toBe(false);
    expect(recordMatches({ ...record, machine: "pokemon_25" }, onChain)).toBe(false);
    expect(recordMatches(record, { ...onChain, opener: server.address })).toBe(false);
  });

  it("does not use a record signed under other rules, even one the chain's hash agrees with", async () => {
    const { d, records } = deps();
    const reply = await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, d);
    if (!reply.ok) throw new Error(reply.message);
    const { data } = await signedOpen(reply.transaction);
    const v1 = { ...records[0], rules: "pack-split-answers-v1" };
    const question = createHash("sha256")
      .update(`pack-split-answers-v1|gen1|${data.splitId}|${PLAYER}|${v1.snapshot}`)
      .digest();
    const onChain = {
      splitId: data.splitId,
      opener: PLAYER,
      machine: data.machine,
      question,
      questionKind: 0,
    };
    expect(recordMatches(v1, onChain)).toBe(false);
  });

  it("decides a split signed under v2 with v3: v3 reads every Card v2 read the same way, and some v2 waited on", async () => {
    const { d, records } = deps();
    const reply = await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, d);
    if (!reply.ok) throw new Error(reply.message);
    const { data } = await signedOpen(reply.transaction);
    const v2 = { ...records[0], rules: "pack-split-answers-v2" };
    const question = createHash("sha256")
      .update(`pack-split-answers-v2|gen1|${data.splitId}|${PLAYER}|${v2.snapshot}`)
      .digest();
    const onChain = {
      splitId: data.splitId,
      opener: PLAYER,
      machine: data.machine,
      question,
      questionKind: 0,
    };
    expect(recordMatches(v2, onChain)).toBe(true);
  });

  it("puts a value question's bounds in the terms, padded to six", async () => {
    const { d } = deps();
    const reply = await openSplit(
      { player: PLAYER, machine: "pokemon_50", question: "beat-the-pack", answer: 0 },
      d,
    );
    if (!reply.ok) throw new Error(reply.message);
    const signed = await signedOpen(reply.transaction);
    expect(signed.data.questionKind).toBe(1);
    expect(signed.data.bounds).toEqual([0n, 50n * USDC, 0n, 0n, 0n, 0n]);
  });

  it("refuses the server's own address as the Player, whose signature would pay the stake", async () => {
    const { d, records } = deps();
    const reply = await openSplit(
      { player: server.address, machine: "pokemon_50", question: "gen1", answer: 0 },
      d,
    );
    expect(reply).toMatchObject({ ok: false, reason: "player-is-server" });
    expect(records).toEqual([]);
  });

  it("refuses a machine whose pulls are not often enough a Card the split can hand over", async () => {
    const low = deps({ handoverShare: () => 0.9233 });
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, low.d),
    ).toMatchObject({ ok: false, reason: "cards-not-handed-over" });
    const unknown = deps({ handoverShare: () => undefined });
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, unknown.d),
    ).toMatchObject({ ok: false, reason: "cards-not-handed-over" });
  });

  it("refuses a machine the server does not offer", async () => {
    const { d, records } = deps();
    const reply = await openSplit(
      { player: PLAYER, machine: "pokemon_1000", question: "gen1", answer: 0 },
      d,
    );
    expect(reply).toMatchObject({ ok: false, reason: "machine-not-offered" });
    expect(records).toEqual([]);
  });

  it("refuses a question the machine's history cannot price", async () => {
    const { d } = deps();
    const reply = await openSplit({ player: PLAYER, machine: "pokemon_50", question: "tier", answer: 0 }, d);
    expect(reply).toMatchObject({ ok: false, reason: "question-not-offered" });
  });

  it("refuses an answer the question does not have, and a question it does not know", async () => {
    const { d } = deps();
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 2 }, d),
    ).toMatchObject({
      ok: false,
      reason: "no-such-answer",
    });
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "rookie" as "gen1", answer: 0 }, d),
    ).toMatchObject({ ok: false, reason: "no-such-question" });
  });

  it("refuses while splits are paused, or when the pack costs more than a split may hold", async () => {
    const paused = deps({
      splitConfig: async () => ({ nextSplitId: 4n, maxPot: 250n * USDC, paused: true }),
    });
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, paused.d),
    ).toMatchObject({ ok: false, reason: "paused" });
    const small = deps({ splitConfig: async () => ({ nextSplitId: 4n, maxPot: 25n * USDC, paused: false }) });
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, small.d),
    ).toMatchObject({ ok: false, reason: "pot-above-max" });
  });

  it("opens the tier question on a pack with no pulls, at prices from the odds and stock the pack states", async () => {
    const { d, records } = deps();
    const reply = await openSplit(
      { player: PLAYER, machine: "eionepiece_25", question: "tier", answer: 3 },
      d,
    );
    if (!reply.ok) throw new Error(reply.message);
    expect(reply.prices).toEqual(["13880000", "6670000", "2070000", "2380000"]);
    const { data } = await signedOpen(reply.transaction);
    expect(data.prices).toEqual([13_880_000n, 6_670_000n, 2_070_000n, 2_380_000n]);
    expect(data.bounds).toEqual([0n, 25n * USDC, 50n * USDC, 125n * USDC, 0n, 0n]);
    expect(records[0]?.snapshot).toMatch(/^[0-9a-f]{32}$/);
    expect(
      recordMatches(records[0] as SplitRecord, {
        splitId: 4n,
        opener: PLAYER,
        machine: data.machine,
        question: data.question,
        questionKind: data.questionKind,
      }),
    ).toBe(true);
  });
});

describe("the questions a pack offers", () => {
  it("are the tier question alone on a pack with no pulls", async () => {
    expect(await offeredQuestions("eionepiece_25", deps().d)).toEqual([
      {
        id: "tier",
        title: "Which tier?",
        answers: [
          { label: "Common", price: "13880000", odds: 75 },
          { label: "Uncommon", price: "6670000", odds: 20 },
          { label: "Rare", price: "2070000", odds: 4 },
          { label: "Epic", price: "2380000", odds: 1 },
        ],
      },
    ]);
  });

  it("still include the tier question while the pull feed is down, since it needs no pulls", async () => {
    const down = deps({
      pulls: async () => {
        throw new Error("the pull feed answered 502");
      },
    });
    expect((await offeredQuestions("eionepiece_25", down.d)).map((q) => q.id)).toEqual(["tier"]);
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, down.d),
    ).toMatchObject({ ok: false, reason: "question-not-offered" });
  });

  it("report a pack whose recorded stock no longer prices its tier question, so it is read again", async () => {
    const stale: string[] = [];
    const moved = deps({
      packs: async () => [{ ...ONE_PIECE_25, ev: 27 } as Pack],
      staleStock: (code) => stale.push(code),
    });
    expect(await offeredQuestions("eionepiece_25", moved.d)).toEqual([]);
    expect(stale).toEqual(["eionepiece_25"]);
  });

  it("do not ask for another reading of a pack a fresh one could not price either: a tier with no chance", async () => {
    const stale: string[] = [];
    const tiers = ONE_PIECE_25.tiers.map((t, i) => (i === 3 ? { ...t, odds: 0 } : t));
    const ev = tiers.reduce(
      (sum, t, i) => sum + (t.odds * (ONE_PIECE_25_STOCK.tiers[i]?.meanCents ?? 0)) / 100,
      0,
    );
    const emptyTier = deps({
      packs: async () => [{ ...ONE_PIECE_25, tiers, ev } as Pack],
      staleStock: (code) => stale.push(code),
    });
    expect(await offeredQuestions("eionepiece_25", emptyTier.d)).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("are every question its pulls can price, Gen 1 first, on a pack with pulls", async () => {
    const questions = await offeredQuestions("pokemon_50", deps().d);
    expect(questions.map((q) => q.id)).toEqual(["gen1", "beat-the-pack", "grade"]);
  });

  it("are none on a pack a split could not be opened on: too dear, not Core enough, not offered, or while paused", async () => {
    const small = deps({ splitConfig: async () => ({ nextSplitId: 4n, maxPot: 20n * USDC, paused: false }) });
    expect(await offeredQuestions("eionepiece_25", small.d)).toEqual([]);
    expect(await offeredQuestions("eionepiece_25", deps({ handoverShare: () => 0.9233 }).d)).toEqual([]);
    expect(await offeredQuestions("eionepiece_100", deps().d)).toEqual([]);
    const paused = deps({
      splitConfig: async () => ({ nextSplitId: 4n, maxPot: 250n * USDC, paused: true }),
    });
    expect(await offeredQuestions("eionepiece_25", paused.d)).toEqual([]);
  });
});
