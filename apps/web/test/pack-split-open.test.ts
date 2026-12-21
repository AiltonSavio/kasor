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
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";
import { cardFacts } from "../src/server/packSplit/answers";
import {
  type OpenSplitDeps,
  offeredQuestions,
  openSplit,
  recordMatches,
  type SplitRecord,
} from "../src/server/packSplit/open";
import type { StockValues } from "../src/server/packSplit/pricing";
import eipokemon50 from "./fixtures/pack-split-eipokemon-50-stock.json";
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

/** Mainnet's eipokemon_50 as read on 2026-12-07, tallied by population and type. */
const EIPOKEMON_50 = { ...eipokemon50.pack, price: 50, buybackPct: 100 } as unknown as Pack;
const EIPOKEMON_50_STOCK = eipokemon50.stock as unknown as StockValues;

let server: KeyPairSigner;
beforeAll(async () => {
  server = await generateKeyPairSigner();
});

function deps(over: Partial<OpenSplitDeps> = {}) {
  const records: SplitRecord[] = [];
  const d: OpenSplitDeps = {
    server,
    usdcMint: address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr"),
    packs: async () => [POKEMON_50, ONE_PIECE_25, EIPOKEMON_50],
    handoverShare: () => 1,
    stock: (code) =>
      code === "eionepiece_25"
        ? ONE_PIECE_25_STOCK
        : code === "eipokemon_50"
          ? EIPOKEMON_50_STOCK
          : undefined,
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
    const reply = await openSplit(
      { player: PLAYER, machine: "eipokemon_50", question: "types", answer: 1 },
      d,
    );
    if (!reply.ok) throw new Error(reply.message);
    expect(reply.answers).toEqual(["Single type", "Dual type"]);
    expect(reply.prices).toEqual(["25950000", "24050000"]);
    expect(reply.splitId).toBe("4");

    const signed = await signedOpen(reply.transaction);
    expect(signed.discriminator).toEqual(Array.from(OPEN_SPLIT_DISCRIMINATOR));
    expect(signed.serverSigned).toBe(true);
    expect(signed.playerSigned).toBe(false);
    expect(signed.data.splitId).toBe(4n);
    expect(signed.data.prices).toEqual([25_950_000n, 24_050_000n]);
    expect(signed.data.answer).toBe(1);
    expect(signed.data.buybackBps).toBe(10_000);
    expect(signed.data.questionKind).toBe(0);
    expect(signed.data.bounds).toEqual([0n, 0n, 0n, 0n, 0n, 0n]);
    expect(Buffer.from(signed.data.machine).toString("hex")).toBe(
      createHash("sha256").update("eipokemon_50").digest("hex"),
    );
    expect(records).toEqual([
      {
        splitId: "4",
        split: reply.split,
        question: Buffer.from(signed.data.question).toString("hex"),
        machine: "eipokemon_50",
        questionId: "types",
        rules: "pack-split-answers-v4",
        snapshot: expect.stringMatching(/^[0-9a-f]{32}$/),
        prices: ["25950000", "24050000"],
      },
    ]);
  });

  it("decides a rarity split only by the cuts its question hash covers, though rarity is not offered for now", () => {
    const record: SplitRecord = {
      splitId: "7",
      split: "S",
      question: "",
      machine: "eipokemon_50",
      questionId: "rarity",
      rules: "pack-split-answers-v4",
      snapshot: "snap-1",
      prices: [],
      cuts: [300, 2_000, 7_500],
    };
    const onChain = {
      splitId: 7n,
      opener: PLAYER,
      machine: createHash("sha256").update("eipokemon_50").digest(),
      question: createHash("sha256")
        .update(`pack-split-answers-v4|rarity|7|${PLAYER}|snap-1|cuts=300,2000,7500`)
        .digest(),
      questionKind: 0,
    };
    expect(recordMatches(record, onChain)).toBe(true);
    expect(recordMatches({ ...record, cuts: [250, 2_000, 7_500] }, onChain)).toBe(false);
    const { cuts: _, ...uncut } = record;
    expect(recordMatches(uncut, onChain)).toBe(false);
  });

  it("opens single or dual type on a Pokémon pack, at prices adding up to the pack price", async () => {
    const { d } = deps();
    const reply = await openSplit(
      { player: PLAYER, machine: "eipokemon_50", question: "types", answer: 1 },
      d,
    );
    if (!reply.ok) throw new Error(reply.message);
    expect(reply.answers).toEqual(["Single type", "Dual type"]);
    expect(reply.prices.reduce((sum, p) => sum + BigInt(p), 0n)).toBe(50n * USDC);
    expect((await signedOpen(reply.transaction)).data.questionKind).toBe(0);
  });

  it("trusts a record only for the split it was signed for, as the chain's hashes show", async () => {
    const { d, records } = deps();
    const reply = await openSplit(
      { player: PLAYER, machine: "eipokemon_50", question: "rarity", answer: 0 },
      d,
    );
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
    const reply = await openSplit(
      { player: PLAYER, machine: "eipokemon_50", question: "rarity", answer: 0 },
      d,
    );
    if (!reply.ok) throw new Error(reply.message);
    const { data } = await signedOpen(reply.transaction);
    const v1 = { ...records[0], rules: "pack-split-answers-v1" };
    const question = createHash("sha256")
      .update(`pack-split-answers-v1|rarity|${data.splitId}|${PLAYER}|${v1.snapshot}`)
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

  it("still decides splits opened under v2 and v3 on the questions no longer offered, Gen 1 and the value ones", async () => {
    const machine = createHash("sha256").update("pokemon_50").digest();
    const opened = (rules: string, questionId: SplitRecord["questionId"], questionKind: number) => {
      const record: SplitRecord = {
        splitId: "7",
        split: "S",
        question: "",
        machine: "pokemon_50",
        questionId,
        rules,
        snapshot: "snap-1",
        prices: [],
      };
      const question = createHash("sha256").update(`${rules}|${questionId}|7|${PLAYER}|snap-1`).digest();
      return recordMatches(record, { splitId: 7n, opener: PLAYER, machine, question, questionKind });
    };
    expect(opened("pack-split-answers-v2", "gen1", 0)).toBe(true);
    expect(opened("pack-split-answers-v3", "gen1", 0)).toBe(true);
    expect(opened("pack-split-answers-v3", "tier", 1)).toBe(true);
    expect(opened("pack-split-answers-v3", "beat-the-pack", 1)).toBe(true);
    expect(opened("pack-split-answers-v3", "tier", 0)).toBe(false);
  });

  it("no longer opens the value questions, Gen 1 or Grade: the stock questions replace them", async () => {
    const { d, records } = deps();
    for (const question of ["tier", "beat-the-pack", "gen1", "grade"] as const) {
      expect(
        await openSplit({ player: PLAYER, machine: "pokemon_50", question, answer: 0 }, d),
      ).toMatchObject({
        ok: false,
        reason: "no-such-question",
      });
    }
    expect(records).toEqual([]);
  });

  it("refuses the server's own address as the Player, whose signature would pay the stake", async () => {
    const { d, records } = deps();
    const reply = await openSplit(
      { player: server.address, machine: "eipokemon_50", question: "rarity", answer: 0 },
      d,
    );
    expect(reply).toMatchObject({ ok: false, reason: "player-is-server" });
    expect(records).toEqual([]);
  });

  it("refuses a machine whose pulls are not often enough a Card the split can hand over", async () => {
    const low = deps({ handoverShare: () => 0.9233 });
    expect(
      await openSplit({ player: PLAYER, machine: "eipokemon_50", question: "rarity", answer: 0 }, low.d),
    ).toMatchObject({ ok: false, reason: "cards-not-handed-over" });
    const unknown = deps({ handoverShare: () => undefined });
    expect(
      await openSplit({ player: PLAYER, machine: "eipokemon_50", question: "rarity", answer: 0 }, unknown.d),
    ).toMatchObject({ ok: false, reason: "cards-not-handed-over" });
  });

  it("refuses a machine the server does not offer", async () => {
    const { d, records } = deps();
    const reply = await openSplit(
      { player: PLAYER, machine: "pokemon_1000", question: "rarity", answer: 0 },
      d,
    );
    expect(reply).toMatchObject({ ok: false, reason: "machine-not-offered" });
    expect(records).toEqual([]);
  });

  it("refuses a question the machine's history cannot price", async () => {
    const { d } = deps();
    const reply = await openSplit(
      { player: PLAYER, machine: "eionepiece_25", question: "rarity", answer: 0 },
      d,
    );
    expect(reply).toMatchObject({ ok: false, reason: "question-not-offered" });
  });

  it("refuses an answer the question does not have, and a question it does not know", async () => {
    const { d } = deps();
    expect(
      await openSplit({ player: PLAYER, machine: "eipokemon_50", question: "rarity", answer: 4 }, d),
    ).toMatchObject({
      ok: false,
      reason: "no-such-answer",
    });
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "rookie" as "grade", answer: 0 }, d),
    ).toMatchObject({ ok: false, reason: "no-such-question" });
  });

  it("refuses while splits are paused, or when the pack costs more than a split may hold", async () => {
    const paused = deps({
      splitConfig: async () => ({ nextSplitId: 4n, maxPot: 250n * USDC, paused: true }),
    });
    expect(
      await openSplit({ player: PLAYER, machine: "eipokemon_50", question: "rarity", answer: 0 }, paused.d),
    ).toMatchObject({ ok: false, reason: "paused" });
    const small = deps({ splitConfig: async () => ({ nextSplitId: 4n, maxPot: 25n * USDC, paused: false }) });
    expect(
      await openSplit({ player: PLAYER, machine: "eipokemon_50", question: "rarity", answer: 0 }, small.d),
    ).toMatchObject({ ok: false, reason: "pot-above-max" });
  });
});

describe("the questions a pack offers", () => {
  it("are How rare is it? first, then the Pokémon questions, on a Pokémon pack priced from its stock", async () => {
    const questions = await offeredQuestions("eipokemon_50", deps().d);
    expect(questions.map((q) => q.id)).toEqual(["rarity", "types", "region", "family"]);
    expect(questions[0]).toEqual({
      id: "rarity",
      title: "How rare is it?",
      answers: [
        { label: "Common: 7,500+ copies", price: "10730000", odds: 24 },
        { label: "Uncommon: 2,000 to 7,499 copies", price: "12220000", odds: 27 },
        { label: "Scarce: 300 to 1,999 copies", price: "13580000", odds: 25 },
        { label: "Rare: under 300 copies or no count", price: "13470000", odds: 24 },
      ],
    });
  });

  it("do not ask a question of another pack type: no Straw Hat, champion role or era on a Pokémon pack", async () => {
    const { d } = deps();
    for (const question of ["crew", "role", "era"] as const) {
      expect(
        await openSplit({ player: PLAYER, machine: "eipokemon_50", question, answer: 0 }, d),
      ).toMatchObject({
        ok: false,
        reason: "no-such-question",
      });
    }
  });

  it("still include the stock's questions while the pull feed is down, since they need no pulls", async () => {
    const down = deps({
      pulls: async () => {
        throw new Error("the pull feed answered 502");
      },
    });
    expect((await offeredQuestions("eipokemon_50", down.d)).map((q) => q.id)).toEqual([
      "rarity",
      "types",
      "region",
      "family",
    ]);
    expect(
      await openSplit({ player: PLAYER, machine: "eipokemon_50", question: "rarity", answer: 0 }, down.d),
    ).toMatchObject({ ok: true });
  });

  it("report a pack whose recorded stock no longer describes it, or was read before Cards were tallied, so it is read again", async () => {
    const stale: string[] = [];
    const moved = deps({
      packs: async () => [{ ...EIPOKEMON_50, ev: 60 } as Pack, ONE_PIECE_25],
      staleStock: (code) => stale.push(code),
    });
    expect(await offeredQuestions("eipokemon_50", moved.d)).toEqual([]);
    expect(await offeredQuestions("eionepiece_25", moved.d)).toEqual([]);
    expect(stale).toEqual(["eipokemon_50", "eionepiece_25"]);
  });

  it("are none on a pack with no stock reading: every question is priced from the stock", async () => {
    expect(await offeredQuestions("pokemon_50", deps().d)).toEqual([]);
  });

  it("are none on a pack a split could not be opened on: too dear, not Core enough, not offered, or while paused", async () => {
    const small = deps({ splitConfig: async () => ({ nextSplitId: 4n, maxPot: 20n * USDC, paused: false }) });
    expect(await offeredQuestions("eipokemon_50", small.d)).toEqual([]);
    expect(await offeredQuestions("eipokemon_50", deps({ handoverShare: () => 0.9233 }).d)).toEqual([]);
    expect(await offeredQuestions("eionepiece_100", deps().d)).toEqual([]);
    const paused = deps({
      splitConfig: async () => ({ nextSplitId: 4n, maxPot: 250n * USDC, paused: true }),
    });
    expect(await offeredQuestions("eipokemon_50", paused.d)).toEqual([]);
  });
});

it("a standalone Pack bookmark cannot request a new Split transaction", async () => {
  const { POST } = await import("../src/app/api/split/open/route");
  const response = await POST(
    new Request("http://localhost/api/split/open", {
      method: "POST",
      body: JSON.stringify({
        player: "So11111111111111111111111111111111111111112",
        machine: "pokemon_25",
        question: "rarity",
        answer: 0,
      }),
    }),
  );
  expect(await response.json()).toMatchObject({ ok: false, reason: "token-required" });
});

it("checks all eight saved choices with lending off and on, independently of the request", async () => {
  const { pageActions } = await import("../src/server/tokenPack/pageActions");
  for (const lending of [false, true]) {
    for (const split of [false, true])
      for (const borrow of [false, true])
        for (const ripAgain of [false, true]) {
          const choices = { split, borrow, ripAgain };
          expect(pageActions(choices, { split: true, lending })).toEqual({
            split,
            borrow: lending ? borrow : false,
            ripAgain: lending && borrow ? ripAgain : false,
          });
          expect(pageActions(choices, { split: false, lending: false })).toEqual({
            split: false,
            borrow: false,
            ripAgain: false,
          });
        }
  }
  expect(pageActions(undefined, { split: true, lending: true })).toEqual({
    split: false,
    borrow: false,
    ripAgain: false,
  });
});

it("quotes and signs only for a current token, selected Pack and funded wallet", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const { tokenSplit } = await import("../src/server/tokenPack/actions");
  const context = { mint: PLAYER, page: "a".repeat(32), revision: 1, source: "button", network: "devnet" };
  const body = { context, player: PLAYER, machine: "eipokemon_50", question: "types", answer: 1 };
  let revision = 1,
    split = true,
    balance = 24_050_000n;
  const { d, records } = deps();
  const run = (change: object = {}) =>
    tokenSplit(
      { ...body, ...change },
      {
        network: "devnet",
        current: () => ({
          id: context.page,
          revision,
          draft: { mint: PLAYER, packs: ["eipokemon_50"], actions: { split, borrow: true, ripAgain: true } },
        }),
        onSale: async () => ["eipokemon_50"],
        lane: () => Promise.resolve(d),
        balance: async () => balance,
      },
    );
  vi.stubEnv("PACK_SPLIT_PAGES", PLAYER);
  expect((await run()).ok, "lane offline").toBe(false);
  vi.stubGlobal(Symbol.for("kasor.packSplitRunner"), { timers: [1] });
  vi.stubEnv("PACK_SPLIT_PAGES", undefined);
  expect((await run()).ok).toBe(false);
  vi.stubEnv("PACK_SPLIT_PAGES", PLAYER);
  for (const [field, change] of Object.entries({
    "design revision": { revision: 2 },
    "design id": { page: "b".repeat(32) },
    network: { network: "mainnet" },
    source: { source: "direct" },
    token: { mint: server.address },
  })) {
    expect(await run({ context: { ...context, ...change } }), field).toMatchObject({
      ok: false,
      reason: "token-required",
    });
  }
  expect(await run({ machine: "pokemon_50" }), "Pack outside the page").toMatchObject({
    ok: false,
    reason: "token-required",
  });
  expect((await run({ player: server.address })).ok).toBe(false);
  expect((await run({ borrow: true })).ok).toBe(false);
  split = false;
  expect((await run()).ok).toBe(false);
  split = true;
  balance--;
  expect((await run()).ok).toBe(false);
  balance++;
  const blockhash = d.blockhash;
  d.blockhash = async () => {
    revision++;
    return blockhash();
  };
  expect((await run()).ok).toBe(false);
  expect(records).toHaveLength(0);
  revision = 1;
  d.blockhash = blockhash;
  const result = await run();
  if (!result.ok || !("transaction" in result)) throw Error("expected a signed opening");
  expect((await signedOpen(result.transaction)).serverSigned).toBe(true);
  expect(records[0]?.context).toEqual(context);
  revision++;
  expect((await run()).ok, "old design").toBe(false);
  revision--;
  vi.stubEnv("PACK_SPLIT_PAGES", "");
  expect((await run()).ok, "removed mint").toBe(false);
  expect(records).toHaveLength(1);
  const { data } = await signedOpen(result.transaction);
  const chain = { ...data, opener: PLAYER };
  const [record] = records;
  expect(recordMatches(record, chain)).toBe(true);
  expect(
    recordMatches(
      { ...record, context: { ...context, network: "devnet", source: "button", revision: 2 } },
      chain,
    ),
  ).toBe(false);
  // The previous runner can still settle a split if the UI is rolled back.
  const legacyHash = createHash("sha256")
    .update(`${record.rules}|types|4|${PLAYER}|${record.snapshot}`)
    .digest("hex");
  expect(legacyHash).toBe(record.question);
});
