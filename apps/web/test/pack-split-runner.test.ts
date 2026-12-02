// Ticket 77, ADR 0006/0007: the server's split runner. Each tick reads every split from the chain and takes the one step its
// state and deadlines allow. Collector Crypt and the chain are fakes; the chain's actions are recorded.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buyTriesFile } from "../src/server/packSplit/records";
import { createSplitRunner, type SplitRunnerDeps, type SplitView } from "../src/server/packSplit/runner";
import type { CcAnswer } from "../src/server/purchases/service";
import delivery from "./fixtures/pack-split-delivery.json";
import fixture from "./fixtures/pack-split-pulls.json";

const USDC = 1_000_000n;
const NOW = 1_800_000_000;
const ANA = "Ana1111111111111111111111111111111111111111";
const BEN = "Ben1111111111111111111111111111111111111111";
// a real devnet delivery: Collector Crypt sending split 4's Card to the split (fixture)
/** The memo as Collector Crypt's answers name it; the chain writes it with ":open" after it. */
const ANSWER_MEMO = delivery.memo;
const MEMO = `${ANSWER_MEMO}:open`;
const CARD = delivery.card;
const DELIVERY = delivery.signature;

function split(over: Partial<SplitView>): SplitView {
  return {
    address: delivery.split,
    id: 7n,
    state: "Full",
    machine: "pokemon_50",
    question: "gen1",
    bounds: [],
    buybackBps: 8_500,
    ccFeePayer: delivery.feePayer,
    pot: 50n * USDC,
    answers: [
      { price: 1n, holder: ANA, refunded: false },
      { price: 1n, holder: BEN, refunded: false },
    ],
    memo: undefined,
    joinDeadline: NOW - 600,
    buyDeadline: NOW + 600,
    decideDeadline: NOW + 86_400,
    ...over,
  };
}

/** Collector Crypt's openPack answer for the fixture pull with this Card name. */
function opened(cardName: string): CcAnswer {
  const pull = fixture.pulls.find((p) => p.attributes.some((a) => a.value === cardName));
  if (!pull) throw new Error(cardName);
  return {
    status: 200,
    body: {
      success: true,
      nft_address: CARD,
      nftWon: {
        id: CARD,
        content: { metadata: { name: pull.name, attributes: pull.attributes }, files: [] },
      },
      transactionSignature: DELIVERY,
    },
  };
}

function harness(splits: SplitView[], cc: Partial<SplitRunnerDeps["cc"]> = {}) {
  const actions: unknown[][] = [];
  const alerts: string[] = [];
  const act =
    (name: string) =>
    async (...args: unknown[]) => {
      actions.push([name, ...args]);
      return `${name}-sig`;
    };
  const deps: SplitRunnerDeps = {
    now: () => NOW * 1000,
    alert: (event) => alerts.push(event),
    cc: {
      generatePack: async () => ({ status: 200, body: { transaction: "Q0NUeA==", memo: ANSWER_MEMO } }),
      openPack: async () => ({ status: 200, body: { code: "WAITING_FOR_WEBHOOK" } }),
      quote: async () => ({ status: 500, body: {} }),
      ...cc,
    },
    chain: {
      splits: async () => splits,
      buy: act("buy"),
      confirm: act("confirm"),
      refund: act("refund"),
      reimburse: act("reimburse"),
      releaseLateCard: act("releaseLateCard"),
      close: act("close"),
      deliveryTransaction: async (signature) => (signature === DELIVERY ? delivery.transaction : null),
      cardAt: async () => "split" as const,
    },
  };
  return { runner: createSplitRunner(deps), actions, alerts, deps };
}

describe("buying the pack", () => {
  it("asks Collector Crypt for the split's pack and pays it from the escrow", async () => {
    const asked: string[][] = [];
    const s = split({});
    const { runner, actions } = harness([s], {
      generatePack: async (player, packType) => {
        asked.push([player, packType]);
        return { status: 200, body: { transaction: "Q0NUeA==", memo: ANSWER_MEMO } };
      },
    });
    await runner.tick();
    expect(asked).toEqual([[s.address, "pokemon_50"]]);
    expect(actions).toEqual([["buy", s, { transaction: "Q0NUeA==", memo: MEMO }]]);
  });

  it("does not pay when Collector Crypt refuses the pack, and says so", async () => {
    const { runner, actions, alerts } = harness([split({})], {
      generatePack: async () => ({ status: 400, body: { error: "Machine is empty" } }),
    });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-pack-refused"]);
  });
});

describe("not asking Collector Crypt for pack after pack", () => {
  it("waits a minute after a pack that was not paid, and stops after three, leaving the split to its refunds", async () => {
    let asked = 0;
    let clock = NOW * 1000;
    const s = split({});
    const { runner, deps, alerts } = harness([s], {
      generatePack: async () => {
        asked++;
        return { status: 200, body: { transaction: "Q0NUeA==", memo: ANSWER_MEMO } };
      },
    });
    deps.now = () => clock;
    deps.chain.buy = async () => {
      throw new Error("Transaction simulation failed");
    };
    await runner.tick();
    await runner.tick();
    expect(asked).toBe(1);
    for (let i = 0; i < 5; i++) {
      clock += 60_000;
      await runner.tick();
    }
    expect(asked).toBe(3);
    expect(alerts.filter((a) => a === "split-buy-given-up")).toEqual(["split-buy-given-up"]);
  });

  it("keeps its count of tries when the server restarts", async () => {
    let asked = 0;
    const tries = new Map();
    const first = harness([split({})], {
      generatePack: async () => {
        asked++;
        return { status: 429, body: {} };
      },
    });
    first.deps.buyTries = tries;
    let clock = NOW * 1000;
    first.deps.now = () => clock;
    const runner = createSplitRunner(first.deps);
    for (let i = 0; i < 3; i++) {
      await runner.tick();
      clock += 60_000;
    }
    const restarted = createSplitRunner(first.deps);
    await restarted.tick();
    expect(asked).toBe(3);
  });

  it("asks for no pack when the tries file holds a count it cannot trust", async () => {
    const dir = mkdtempSync(join(tmpdir(), "split-tries-"));
    for (const [name, text] of [
      ["negative", JSON.stringify({ [delivery.split]: { count: -1, nextAt: 0, gaveUp: false } })],
      ["array", "[]"],
    ]) {
      const file = join(dir, `${name}.json`);
      writeFileSync(file, text);
      let asked = 0;
      const { deps } = harness([split({})], {
        generatePack: async () => {
          asked++;
          return { status: 429, body: {} };
        },
      });
      deps.buyTries = buyTriesFile(file);
      await createSplitRunner(deps).tick();
      expect(asked, name).toBe(0);
    }
    rmSync(dir, { recursive: true });
  });

  it("counts a refused pack as a try too", async () => {
    let asked = 0;
    const { runner } = harness([split({})], {
      generatePack: async () => {
        asked++;
        return { status: 429, body: {} };
      },
    });
    await runner.tick();
    await runner.tick();
    expect(asked).toBe(1);
  });
});

describe("confirming the Card", () => {
  const paid = (over: Partial<SplitView> = {}) => split({ state: "Paid", memo: MEMO, ...over });

  it("waits while Collector Crypt has not opened the pack", async () => {
    const { runner, actions } = harness([paid()]);
    await runner.tick();
    expect(actions).toEqual([]);
  });

  it("confirms the answer the Card makes true, with Collector Crypt's delivery signature", async () => {
    const s = paid();
    const asked: string[] = [];
    const { runner, actions } = harness([s], {
      openPack: async (memo) => {
        asked.push(memo);
        return opened("Paldean Wooper");
      },
    });
    await runner.tick();
    expect(asked).toEqual([ANSWER_MEMO]); // openPack takes the memo without ":open"
    expect(actions).toEqual([["confirm", s, { answer: 1, card: CARD, deliverySignature: DELIVERY }]]);
  });

  it("waits while the delivery transaction is not finalized", async () => {
    const { runner, actions, deps } = harness([paid()], { openPack: async () => opened("Paldean Wooper") });
    deps.chain.deliveryTransaction = async () => null;
    await runner.tick();
    expect(actions).toEqual([]);
  });

  it("does not confirm a Card the delivery transaction did not send to this split, and says so", async () => {
    const other = paid({ address: "Other11111111111111111111111111111111111111" });
    const { runner, actions, alerts } = harness([other], { openPack: async () => opened("Paldean Wooper") });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-delivery-unproven"]);
  });

  it("does not confirm a pNFT the split cannot hand over, and says so", async () => {
    // the real delivery made into a pNFT one, which the shared delivery check accepts
    const tx = structuredClone(delivery.transaction) as {
      meta: Record<string, unknown>;
      transaction: { message: { instructions: Record<string, unknown>[] } };
    };
    tx.transaction.message.instructions[1] = {
      programId: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
      data: "D9kCuD4PTuQuyCK",
      accounts: [CARD, delivery.split],
    };
    const balance = (amount: string) => [{ mint: CARD, owner: delivery.split, uiTokenAmount: { amount } }];
    tx.meta.preTokenBalances = [];
    tx.meta.postTokenBalances = balance("1");
    const { runner, actions, alerts, deps } = harness([paid()], { openPack: async () => opened("Gloom") });
    deps.chain.deliveryTransaction = async () => tx;
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-card-not-core"]);
  });

  it("does not confirm a legacy NFT pull, which is a Token Metadata transfer and not a Core one, and says so", async () => {
    // Collector Crypt's own `nft` standard: the delivery check cannot tell it from a pNFT, and the split hands over Core only
    const tx = structuredClone(delivery.transaction) as {
      meta: Record<string, unknown>;
      transaction: { message: { instructions: Record<string, unknown>[] } };
    };
    tx.transaction.message.instructions[1] = {
      programId: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
      data: "D9kCuD4PTuQuyCK",
      accounts: [CARD, delivery.split],
    };
    const balance = (amount: string) => [{ mint: CARD, owner: delivery.split, uiTokenAmount: { amount } }];
    tx.meta.preTokenBalances = [];
    tx.meta.postTokenBalances = balance("1");
    const { runner, actions, alerts, deps } = harness([paid()], {
      openPack: async () => opened("Gloom"),
    });
    deps.chain.deliveryTransaction = async () => tx;
    await runner.tick();
    expect(actions.filter((a) => a[0] === "confirm")).toEqual([]);
    expect(alerts).toEqual(["split-card-not-core"]);
  });

  it("does not confirm a legacy NFT pull sent by a plain Token program transfer either", async () => {
    const tx = structuredClone(delivery.transaction) as {
      transaction: { message: { instructions: Record<string, unknown>[] } };
    };
    tx.transaction.message.instructions[1] = {
      programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      data: "3Bxs4h24hBtQy9rw",
      accounts: [CARD, delivery.split],
    };
    const { runner, actions, alerts, deps } = harness([paid()], {
      openPack: async () => opened("Gloom"),
    });
    deps.chain.deliveryTransaction = async () => tx;
    await runner.tick();
    expect(actions.filter((a) => a[0] === "confirm")).toEqual([]);
    expect(alerts).toEqual(["split-delivery-unproven"]);
  });

  it("waits, rather than read PSA 8 or lower, when a PSA Card's grade is missing", async () => {
    const bare = opened("Mew EX");
    const body = bare.body as { nftWon: { content: { metadata: { attributes: { trait_type: string }[] } } } };
    const metadata = body.nftWon.content.metadata;
    metadata.attributes = metadata.attributes.filter((a) => a.trait_type !== "The Grade");
    const { runner, actions, alerts } = harness([paid({ question: "grade" })], {
      openPack: async () => bare,
    });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-card-unreadable"]);
  });

  it("reads only the title of a full name, never the set: a trainer from the 151 set is not Mew", async () => {
    const bare = opened("Gloom");
    const body = bare.body as {
      nftWon: { content: { metadata: { json_name?: string; attributes: { trait_type: string }[] } } };
    };
    const metadata = body.nftWon.content.metadata;
    metadata.json_name = "2023 #203 Erika's Invitation PSA 9 Mew EN-151";
    metadata.attributes = metadata.attributes.filter((a) => a.trait_type !== "Card Name");
    const s = paid();
    const { runner, actions } = harness([s], { openPack: async () => bare });
    await runner.tick();
    expect(actions).toEqual([["confirm", s, { answer: 1, card: CARD, deliverySignature: DELIVERY }]]);
  });

  it("waits when a dated full name does not have the number, title and grader it is read by", async () => {
    const bare = opened("Gloom");
    const body = bare.body as {
      nftWon: { content: { metadata: { json_name?: string; attributes: { trait_type: string }[] } } };
    };
    const metadata = body.nftWon.content.metadata;
    metadata.json_name = "2026 #12 Charizard Mew collection";
    metadata.attributes = metadata.attributes.filter((a) => a.trait_type !== "Card Name");
    const { runner, actions, alerts } = harness([paid()], { openPack: async () => bare });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-card-unreadable"]);
  });

  it("v3 decides a Card whose plain name has no year and number (devnet split 17's Mega Dragonite EX)", async () => {
    const bare = opened("Gloom");
    const body = bare.body as {
      nftWon: { content: { metadata: { json_name?: string; attributes: { trait_type: string }[] } } };
    };
    const metadata = body.nftWon.content.metadata;
    metadata.json_name = "Mega Dragonite EX";
    metadata.attributes = metadata.attributes.filter((a) => a.trait_type !== "Card Name");
    const s = paid();
    const { runner, actions } = harness([s], { openPack: async () => bare });
    await runner.tick();
    expect(actions).toEqual([["confirm", s, { answer: 0, card: CARD, deliverySignature: DELIVERY }]]);
  });

  it("reads a Card with no Card Name trait (as devnet Cards come) by its full metadata name", async () => {
    // split 5's devnet answer had 17 traits and no Card Name; its json_name held the whole name
    const bare = opened("Gloom");
    const body = bare.body as {
      nftWon: { content: { metadata: { json_name?: string; attributes: { trait_type: string }[] } } };
    };
    const metadata = body.nftWon.content.metadata;
    metadata.json_name = "1999 #4 Charizard-Holo PSA 8 Base Set";
    metadata.attributes = metadata.attributes.filter((a) => a.trait_type !== "Card Name");
    const s = paid();
    const { runner, actions } = harness([s], { openPack: async () => bare });
    await runner.tick();
    expect(actions).toEqual([["confirm", s, { answer: 0, card: CARD, deliverySignature: DELIVERY }]]);
  });

  it("waits, and says so, when Collector Crypt's answer has no metadata to decide the question from", async () => {
    const bare = opened("Paldean Wooper");
    const body = bare.body as { nftWon: { content: { metadata: Record<string, unknown> } } };
    body.nftWon.content.metadata = { name: "2023 Paldean Wooper" };
    const { runner, actions, alerts } = harness([paid()], { openPack: async () => bare });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-card-unreadable"]);
  });

  it("decides a value question from Collector Crypt's Quote, as the program checks it", async () => {
    // $50 pack, 85% buyback: a $42.50 Quote is a $50 Card, so it beats the pack
    const s = paid({ question: "beat-the-pack", bounds: [0n, 50n * USDC] });
    const quote = {
      price: "42500000",
      expiresAt: NOW + 600,
      quoteId: "9",
      destinationOwner: "Pool111111111111111111111111111111111111111",
      memo: "q",
      ed25519Instruction: { programId: "Ed25519SigVerify111111111111111111111111111", data: "AA==" },
    };
    const asked: string[][] = [];
    const { runner, actions } = harness([s], {
      openPack: async () => opened("Gloom"), // insured at $35: the metadata alone would say it lost
      quote: async (seller, card) => {
        asked.push([seller, card]);
        return { status: 200, body: { quote } };
      },
    });
    await runner.tick();
    expect(asked).toEqual([[s.address, CARD]]);
    expect(actions).toEqual([["confirm", s, { answer: 1, card: CARD, deliverySignature: DELIVERY, quote }]]);
  });

  it("does not confirm a value question without a Quote, and says so", async () => {
    const { runner, actions, alerts } = harness([paid({ question: "tier", bounds: [0n, 60n * USDC] })], {
      openPack: async () => opened("Gloom"),
    });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-quote-refused"]);
  });

  it("reimburses every holder once the decide deadline has passed without a Card", async () => {
    const s = paid({
      decideDeadline: NOW - 1,
      answers: [
        { price: 1n, holder: ANA, refunded: true },
        { price: 1n, holder: BEN, refunded: false },
      ],
    });
    const { runner, actions } = harness([s]);
    await runner.tick();
    expect(actions).toEqual([["reimburse", s, 1]]);
  });
});

describe("refunds and cleanup", () => {
  it("refunds every stake of a split that did not fill, or was not bought, in time", async () => {
    const unfilled = split({
      state: "Open",
      joinDeadline: NOW - 1,
      answers: [
        { price: 1n, holder: ANA, refunded: false },
        { price: 1n, refunded: false },
      ],
    });
    const unbought = split({ id: 8n, buyDeadline: NOW - 1 });
    const { runner, actions } = harness([unfilled, unbought]);
    await runner.tick();
    expect(actions).toEqual([
      ["refund", unfilled, 0],
      ["refund", unbought, 0],
      ["refund", unbought, 1],
    ]);
  });

  it("leaves an open split alone while Players may still join", async () => {
    const { runner, actions } = harness([split({ state: "Open", joinDeadline: NOW + 60 })]);
    await runner.tick();
    expect(actions).toEqual([]);
  });

  it("sends a Card that arrives after the reimbursement to the Treasury", async () => {
    const s = split({ state: "Reimbursed", memo: MEMO });
    const { runner, actions } = harness([s], { openPack: async () => opened("Gloom") });
    await runner.tick();
    expect(actions).toEqual([["releaseLateCard", s, CARD]]);
  });

  it("asks no more once the late Card has gone, and none when the split no longer holds it", async () => {
    let asked = 0;
    const s = split({ state: "Reimbursed", memo: MEMO });
    const openPack = async () => {
      asked++;
      return opened("Gloom");
    };
    const { runner, actions } = harness([s], { openPack });
    await runner.tick();
    await runner.tick();
    expect(actions).toEqual([["releaseLateCard", s, CARD]]);
    expect(asked).toBe(1);

    const restarted = harness([s], { openPack });
    restarted.deps.chain.cardAt = async () => "treasury";
    await restarted.runner.tick();
    await restarted.runner.tick();
    expect(restarted.actions).toEqual([]);
    expect(asked).toBe(2);
  });

  it("tries again when it cannot tell where the late Card is", async () => {
    const s = split({ state: "Reimbursed", memo: MEMO });
    const { runner, actions, deps } = harness([s], { openPack: async () => opened("Gloom") });
    let where: "unknown" | "split" = "unknown";
    deps.chain.cardAt = async () => where;
    await runner.tick();
    expect(actions).toEqual([]);
    where = "split";
    await runner.tick();
    expect(actions).toEqual([["releaseLateCard", s, CARD]]);
  });

  it("stops asking about a reimbursed split a week after its decide deadline", async () => {
    let asked = 0;
    const old = split({ state: "Reimbursed", memo: MEMO, decideDeadline: NOW - 7 * 86_400 - 1 });
    const { runner } = harness([old], {
      openPack: async () => {
        asked++;
        return opened("Gloom");
      },
    });
    await runner.tick();
    expect(asked).toBe(0);
  });

  it("pays the other holders when one refund fails", async () => {
    const s = split({ buyDeadline: NOW - 1 });
    const { runner, actions, alerts, deps } = harness([s]);
    const refund = deps.chain.refund;
    deps.chain.refund = async (sp, answer) => {
      if (answer === 0) throw new Error("account not found");
      return refund(sp, answer);
    };
    await runner.tick();
    expect(actions).toEqual([["refund", s, 1]]);
    expect(alerts).toEqual(["split-step-failed"]);
  });

  it("closes a finished split, a cancelled one, and one whose stakes are all refunded", async () => {
    const done = split({ state: "Done" });
    const cancelled = split({ id: 8n, state: "Cancelled" });
    const refunded = split({
      id: 9n,
      state: "Refunding",
      answers: [
        { price: 1n, holder: ANA, refunded: true },
        { price: 1n, holder: BEN, refunded: true },
      ],
    });
    const { runner, actions } = harness([done, cancelled, refunded]);
    await runner.tick();
    expect(actions).toEqual([
      ["close", done],
      ["close", cancelled],
      ["close", refunded],
    ]);
  });

  it("refunds and reimburses a split the server has no record of, from the chain alone", async () => {
    const unknown = { machine: undefined, question: undefined };
    const unbought = split({ ...unknown, buyDeadline: NOW - 1 });
    const unopened = split({ ...unknown, id: 8n, state: "Paid", memo: MEMO, decideDeadline: NOW - 1 });
    const { runner, actions } = harness([unbought, unopened]);
    await runner.tick();
    expect(actions).toEqual([
      ["refund", unbought, 0],
      ["refund", unbought, 1],
      ["reimburse", unopened, 0],
      ["reimburse", unopened, 1],
    ]);
  });

  it("does not buy or confirm a split the server has no record of, and says so", async () => {
    const unknown = { machine: undefined, question: undefined };
    const { runner, actions, alerts } = harness(
      [split(unknown), split({ ...unknown, id: 8n, state: "Paid", memo: MEMO })],
      { openPack: async () => opened("Gloom") },
    );
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-unknown", "split-unknown"]);
  });

  it("says a step failed once, not on every tick, until the failure changes", async () => {
    const s = split({ state: "Done" });
    const { runner, alerts, deps } = harness([s]);
    let error = "blockhash not found";
    deps.chain.close = async () => {
      throw new Error(error);
    };
    await runner.tick();
    await runner.tick();
    expect(alerts).toEqual(["split-step-failed"]);
    error = "insufficient funds";
    await runner.tick();
    expect(alerts).toEqual(["split-step-failed", "split-step-failed"]);
  });

  it("keeps going when one split's step fails, and says which", async () => {
    const failing = split({ state: "Done" });
    const next = split({ id: 8n, state: "Cancelled" });
    const { runner, actions, alerts, deps } = harness([failing, next]);
    const close = deps.chain.close;
    deps.chain.close = async (s) => {
      if (s === failing) throw new Error("blockhash not found");
      return close(s);
    };
    await runner.tick();
    expect(actions).toEqual([["close", next]]);
    expect(alerts).toEqual(["split-step-failed"]);
  });
});
