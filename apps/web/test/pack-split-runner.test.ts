// Ticket 77, ADR 0006/0007: the server's split runner. Each tick reads every split from the chain and takes the one step its
// state and deadlines allow. Collector Crypt and the chain are fakes; the chain's actions are recorded.
import { describe, expect, it } from "vitest";
import { createSplitRunner, type SplitRunnerDeps, type SplitView } from "../src/server/packSplit/runner";
import type { CcAnswer } from "../src/server/purchases/service";
import fixture from "./fixtures/pack-split-pulls.json";

const USDC = 1_000_000n;
const NOW = 1_800_000_000;
const ANA = "Ana1111111111111111111111111111111111111111";
const BEN = "Ben1111111111111111111111111111111111111111";
/** The memo as Collector Crypt's answers name it; the chain writes it with ":open" after it. */
const ANSWER_MEMO = "cc-11111111-2222-3333-4444-555555555555";
const MEMO = `${ANSWER_MEMO}:open`;
const CARD = "G4Tm6pk79WqHqQ2Nzz3juSVNF4dGLrWdNhZnQBY8kEQd";

function split(over: Partial<SplitView>): SplitView {
  return {
    address: "Sp1it11111111111111111111111111111111111111",
    id: 7n,
    state: "Full",
    machine: "pokemon_50",
    question: "gen1",
    bounds: [],
    buybackBps: 8_500,
    pot: 50n * USDC,
    answers: [
      { holder: ANA, refunded: false },
      { holder: BEN, refunded: false },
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
      transactionSignature: "DeliverySig",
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
    expect(actions).toEqual([["confirm", s, { answer: 1, card: CARD, deliverySignature: "DeliverySig" }]]);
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
    expect(actions).toEqual([
      ["confirm", s, { answer: 1, card: CARD, deliverySignature: "DeliverySig", quote }],
    ]);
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
        { holder: ANA, refunded: true },
        { holder: BEN, refunded: false },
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
      answers: [{ holder: ANA, refunded: false }, { refunded: false }],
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

  it("closes a finished split, a cancelled one, and one whose stakes are all refunded", async () => {
    const done = split({ state: "Done" });
    const cancelled = split({ id: 8n, state: "Cancelled" });
    const refunded = split({
      id: 9n,
      state: "Refunding",
      answers: [
        { holder: ANA, refunded: true },
        { holder: BEN, refunded: true },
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
