import {
  FORFEIT_COMPRESSED_DISCRIMINATOR,
  FORFEIT_LOST_COMPRESSED_DISCRIMINATOR,
  findKasorPda,
  forfeitStart,
  LoanState,
  type LostCompressedCard,
  SETTLE_COMPRESSED_DISCRIMINATOR,
  STANDARD_COMPRESSED,
} from "@kasor/sdk";
import { type Address, address, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { COMPRESSED_CARD, COMPRESSED_TABLE, compressedLeaf, drawnLoan, Harness, T0 } from "./bot-harness";

const BIG = { discoveryIntervalSecs: 100_000_000 };
const START = Number(forfeitStart(BigInt(T0 + 3_600), BigInt(T0 - 900)));
const ELSEWHERE = address("2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5");

const startsWith = (data: Uint8Array | undefined, prefix: ArrayLike<number>) =>
  !!data && Array.from(prefix).every((b, i) => data[i] === b);
const last = (h: Harness): Instruction | undefined => h.sent.at(-1)?.instructions.at(-1);
const raised = (h: Harness) => h.alerts.map((a) => a.event).filter((e) => e !== "unsettled-at-window-end");

/** The Card as `lostCompressedCard` reads it once Collector Crypt moved it to `ELSEWHERE`. */
const movedAway = (): LostCompressedCard => {
  const leaf = compressedLeaf(ELSEWHERE);
  return {
    card: leaf.card,
    tree: leaf.tree,
    nonce: BigInt(leaf.leaf.nonce),
    root: leaf.leaf.root as Uint8Array,
    leafNow: {
      __kind: "Leaf",
      owner: ELSEWHERE,
      delegate: ELSEWHERE,
      dataHash: leaf.leaf.dataHash,
      creatorHash: leaf.leaf.creatorHash,
      collectionHash: new Uint8Array(32),
      assetDataHash: leaf.leaf.assetDataHash,
      flags: 0,
    },
    proof: leaf.proof,
  };
};

async function discovered(loan = {}, settings = {}) {
  const h = await Harness.createCompressed(loan, { ...BIG, ...settings });
  await h.bot.tick();
  return h;
}

async function custody(): Promise<Address> {
  return (await findKasorPda("custody", COMPRESSED_CARD))[0];
}

describe("a compressed Card's Loan at its Deadline", () => {
  it("is settled with settle_compressed by the Bot, through our compressed table", async () => {
    const h = await discovered();
    expect(h.events("loan-discovered")[0]?.fields).toMatchObject({ card: COMPRESSED_CARD, standard: 3 });
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.tables).toEqual([COMPRESSED_TABLE]);
    expect(startsWith(last(h)?.data as Uint8Array, SETTLE_COMPRESSED_DISCRIMINATOR)).toBe(true);
    expect(h.events("loan-settled")[0]?.fields).toMatchObject({ card: COMPRESSED_CARD });
    expect(h.alerts).toEqual([]);
  });

  it("says our compressed table is missing, not the pNFT one, when the Bot has none", async () => {
    const h = await Harness.createCompressed({}, BIG);
    h.compressedTable = false;
    h.bot = h.build(BIG);
    await h.bot.tick();
    h.at(603);
    await h.bot.tick();
    expect(raised(h)).toContain("compressed-not-configured");
    expect(raised(h)).not.toContain("pnft-not-configured");
  });
});

describe("a compressed Card the Custody can never move again", () => {
  for (const [what, setUp] of [
    [
      "moved away by Collector Crypt",
      async (h: Harness) => {
        h.compressed.set(COMPRESSED_CARD, compressedLeaf(ELSEWHERE));
        h.lost.set(COMPRESSED_CARD, movedAway());
      },
    ],
    [
      "burned",
      async (h: Harness) => {
        h.compressed.set(COMPRESSED_CARD, null);
        h.lost.set(COMPRESSED_CARD, { ...movedAway(), leafNow: { __kind: "Burned" } });
      },
    ],
  ] as const) {
    it(`${what}: is reported to a person, and closed as lost once a Forfeit would open`, async () => {
      const h = await discovered();
      await setUp(h);
      h.at(603);
      await h.bot.tick();
      expect(h.sent).toHaveLength(0);
      expect(raised(h)).toEqual(["compressed-card-lost"]);
      h.now = START + 45;
      await h.bot.tick();
      expect(h.sent).toHaveLength(1);
      expect(startsWith(last(h)?.data as Uint8Array, FORFEIT_LOST_COMPRESSED_DISCRIMINATOR)).toBe(true);
      expect(raised(h)).toContain("forfeit-sent");
      expect(h.alerts.find((a) => a.event === "forfeit-sent")?.text).toMatch(/closed as lost/);
      expect(h.loans.size).toBe(0);
    });
  }

  it("back in its Custody when its close is built: nothing is sent, never an ordinary Forfeit in its place", async () => {
    const h = await discovered();
    h.compressed.set(COMPRESSED_CARD, compressedLeaf(ELSEWHERE));
    h.lostAnswers = [movedAway(), "not-lost"];
    h.now = START + 45;
    await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    expect(h.events("compressed-card-back")).toHaveLength(1);
    expect(h.loans.size).toBe(1);
  });

  it("frozen in its Custody: is reported and waited on, never closed as lost", async () => {
    const h = await discovered();
    h.compressed.set(COMPRESSED_CARD, compressedLeaf(await custody(), { locked: true }));
    h.lost.set(COMPRESSED_CARD, "not-lost");
    h.now = START + 45;
    await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    expect(raised(h)).toEqual(["compressed-card-frozen"]);
  });
});

describe("a compressed Card's Loan never drawn", () => {
  const HOUR = 3_600;

  it("is closed as lost once its Card is moved away, at its next hourly look", async () => {
    const h = await discovered({ state: LoanState.Deposited });
    expect(h.sent).toHaveLength(0);
    h.compressed.set(COMPRESSED_CARD, compressedLeaf(ELSEWHERE));
    h.lost.set(COMPRESSED_CARD, movedAway());
    h.now += HOUR - 1;
    await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    h.now += 1;
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(startsWith(last(h)?.data as Uint8Array, FORFEIT_LOST_COMPRESSED_DISCRIMINATOR)).toBe(true);
    expect(startsWith(last(h)?.data as Uint8Array, FORFEIT_COMPRESSED_DISCRIMINATOR)).toBe(false);
    expect(h.events("loan-lost-close-sent")[0]?.fields).toMatchObject({ card: COMPRESSED_CARD });
    expect(h.loans.size).toBe(0);
  });

  it("is settled at its Deadline once its Player draws, as any drawn Loan", async () => {
    const h = await Harness.createCompressed({ state: LoanState.Deposited }, { discoveryIntervalSecs: 120 });
    await h.bot.tick();
    h.loans.set(h.loanAddr, drawnLoan(h.player, { card: COMPRESSED_CARD, standard: STANDARD_COMPRESSED }));
    h.at(603);
    await h.bot.tick();
    expect(h.sent).toHaveLength(1);
    expect(startsWith(last(h)?.data as Uint8Array, SETTLE_COMPRESSED_DISCRIMINATOR)).toBe(true);
  });

  it("is left open while its Card is frozen in the Custody or cannot be read", async () => {
    const h = await discovered({ state: LoanState.Deposited });
    h.compressed.set(COMPRESSED_CARD, compressedLeaf(await custody(), { locked: true }));
    h.now += HOUR;
    await h.bot.tick();
    h.lost.delete(COMPRESSED_CARD);
    h.now += HOUR;
    await h.bot.tick();
    expect(h.sent).toHaveLength(0);
    expect(h.loans.size).toBe(1);
  });
});
