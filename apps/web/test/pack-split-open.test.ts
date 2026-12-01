// Ticket 77, ADR 0006/0007: opening a Pack Split. The server co-signs only its own prices, for a machine it offers and a
// question the machine's history can price. The tests decode the transaction the server signed.
import { createHash } from "node:crypto";
import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  getOpenSplitInstructionDataDecoder,
  OPEN_SPLIT_DISCRIMINATOR,
} from "@card-margin/sdk";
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
import { type OpenSplitDeps, openSplit, recordMatches, type SplitRecord } from "../src/server/packSplit/open";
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

let server: KeyPairSigner;
beforeAll(async () => {
  server = await generateKeyPairSigner();
});

function deps(over: Partial<OpenSplitDeps> = {}) {
  const records: SplitRecord[] = [];
  const d: OpenSplitDeps = {
    server,
    usdcMint: address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr"),
    packs: async () => [POKEMON_50],
    coreShare: () => 1,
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

/** The open_split instruction's data and the server's signature check, read back from the transaction's bytes. */
async function signedOpen(transaction: string) {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(transaction));
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (!("instructions" in message)) throw new Error("not a v0 message");
  const ix = message.instructions.find(
    (i) => message.staticAccounts[i.programAddressIndex] === CARD_MARGIN_PROGRAM_ADDRESS,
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
    // sha256("pokemon_50"), from sha256sum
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
    // a damaged line: another question, another machine, another opener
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
    // the question hash as open_split wrote it under v1: rules|question|split id|opener|snapshot (ADR 0007)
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

  it("refuses a machine whose pulls are not Core often enough for the split to move the Card", async () => {
    // pokemon_50's checked-in devnet verdict on 2026-11-26: 92.33% Core
    const low = deps({ coreShare: () => 0.9233 });
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, low.d),
    ).toMatchObject({ ok: false, reason: "machine-not-core" });
    const unknown = deps({ coreShare: () => undefined });
    expect(
      await openSplit({ player: PLAYER, machine: "pokemon_50", question: "gen1", answer: 0 }, unknown.d),
    ).toMatchObject({ ok: false, reason: "machine-not-core" });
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
    // the 25 pulls hold one Epic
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
});
