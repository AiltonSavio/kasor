import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address } from "@solana/kit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import longPacks from "../../../programs/kasor_rooms/tests/fixtures/pack-messages.json";
import policy from "../../service/test/fixtures/policy-devnet.json";
import { buyTriesFile, splitHandovers } from "../src/server/packSplit/records";
import {
  type Confirmation,
  createSplitRunner,
  type Decided,
  type SplitHandover,
  type SplitRunnerDeps,
  type SplitView,
} from "../src/server/packSplit/runner";
import { splitScore } from "../src/server/packSplit/score";
import { splitOutcomes } from "../src/server/packSplit/summaries";
import type { CcAnswer } from "../src/server/purchases/service";
import signedQuote from "./fixtures/cc-quote-custody.json";
import compressedDelivery from "./fixtures/cnft-delivery-devnet.json";
import delivery from "./fixtures/pack-split-delivery.json";
import fixture from "./fixtures/pack-split-pulls.json";
import shortPacks from "./fixtures/pack-tx-e1.json";

const USDC = 1_000_000n;
const NOW = 1_800_000_000;
const ANA = "Ana1111111111111111111111111111111111111111";
const BEN = "Ben1111111111111111111111111111111111111111";
const short = shortPacks.packs[0];
const ANSWER_MEMO = delivery.memo;
const MEMO = `${ANSWER_MEMO}:open`;
const CARD = address(delivery.card);
const DELIVERY = delivery.signature;
const HELD = { standard: "core", address: CARD, ruleSet: null } as const;
const FOUNDATION = address("eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9");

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
    ...(over.state === "Done" && { decided: { card: CARD, answer: 0 } }),
    ...over,
  };
}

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
  const stored = new Map<string, Decided | undefined>();
  const signed: SplitHandover[] = [];
  const deps: SplitRunnerDeps = {
    outcomes: {
      has: (at) => stored.has(at),
      put: (view, decided) => {
        if (!stored.has(view.address)) stored.set(view.address, decided);
      },
    },
    handovers: { put: (h) => void signed.push(h), all: () => signed },
    now: () => NOW * 1000,
    alert: (event) => alerts.push(event),
    cc: {
      generatePack: async () => ({ status: 200, body: { transaction: short.transaction, memo: short.memo } }),
      openPack: async () => ({ status: 200, body: { code: "WAITING_FOR_WEBHOOK" } }),
      quote: async () => ({ status: 500, body: {} }),
      population: async () => ({ status: 500, body: {} }),
      ...cc,
    },
    chain: {
      splits: async () => splits,
      buy: act("buy"),
      confirm: async (s, confirmation, sending) => {
        sending({ signature: `handover-${signed.length + 1}`, lastValidBlockHeight: 100n });
        actions.push(["confirm", s, confirmation]);
        return "confirm-sig";
      },
      attempt: async () => ({ outcome: "not-landed", why: "expired" }),
      refund: act("refund"),
      reimburse: act("reimburse"),
      releaseLateCard: act("releaseLateCard"),
      close: act("close"),
      deliveryTransaction: async (signature) => (signature === DELIVERY ? delivery.transaction : null),
      cardOf: async () => HELD,
      cardAt: async () => "split" as const,
      quotePolicy: async () => ({
        ccProgram: address(policy.owner),
        usdcMint: address(signedQuote.response.quote.paymentMint),
        policyData: new Uint8Array(Buffer.from(policy.data, "base64")),
      }),
    },
  };
  return { runner: createSplitRunner(deps), actions, alerts, deps, stored, signed };
}

describe("buying the pack", () => {
  it("asks Collector Crypt for the split's pack and pays it from the escrow", async () => {
    const asked: string[][] = [];
    const s = split({});
    const { runner, actions } = harness([s], {
      generatePack: async (player, packType) => {
        asked.push([player, packType]);
        return { status: 200, body: { transaction: short.transaction, memo: short.memo } };
      },
    });
    await runner.tick();
    expect(asked).toEqual([[s.address, "pokemon_50"]]);
    expect(actions).toEqual([["buy", s, { transaction: short.transaction, memo: `${short.memo}:open` }]]);
  });

  it("pays the full signed terms and opens and proves delivery by the stored order id", async () => {
    const { transaction, memo, payMemo } = longPacks.packs[0];
    const s = split({});
    const asked: string[] = [];
    const tx = JSON.parse(JSON.stringify(delivery.transaction).replaceAll(ANSWER_MEMO, memo));
    const { runner, actions, deps } = harness([s], {
      generatePack: async () => ({ status: 200, body: { transaction, memo } }),
      openPack: async (id) => {
        asked.push(id);
        return opened("Pikachu V-Union");
      },
    });
    deps.chain.deliveryTransaction = async () => tx;
    await runner.tick();
    expect(actions).toEqual([["buy", s, { transaction, memo: payMemo }]]);
    s.state = "Paid";
    s.memo = payMemo.slice(0, 44);
    await runner.tick();
    expect(asked).toEqual([memo]);
    expect(actions[1]?.[0]).toBe("confirm");
  });

  it("refuses a generated order id different from the signed memo", async () => {
    const { runner, actions, alerts } = harness([split({})], {
      generatePack: async () => ({
        status: 200,
        body: { transaction: longPacks.packs[0].transaction, memo: short.memo },
      }),
    });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-pack-refused"]);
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
        return { status: 200, body: { transaction: short.transaction, memo: short.memo } };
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
    expect(actions).toEqual([["confirm", s, { answer: 1, card: HELD, deliverySignature: DELIVERY }]]);
  });

  it("keeps the delivered rarity for the Split result independently of the winning answer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "split-result-"));
    try {
      const outcomes = splitOutcomes(join(dir, "outcomes.jsonl"));
      const s = paid();
      const open = opened("Paldean Wooper");
      const { deps } = harness([s], {
        openPack: async () => ({ ...open, body: { ...(open.body as object), rarity: "Rare" } }),
      });
      await createSplitRunner({ ...deps, outcomes }).tick();
      expect(outcomes.byAddress(s.address)?.score).toEqual({ unscored: "no-page-context" });
      expect(outcomes.byAddress(s.address)?.outcome).toMatchObject({ card: CARD, answer: 1, rarity: "Rare" });
    } finally {
      rmSync(dir, { recursive: true });
    }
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

  const tokenMetadataDelivery = () => {
    const tx = structuredClone(delivery.transaction) as {
      meta: Record<string, unknown>;
      transaction: { message: { instructions: Record<string, unknown>[] } };
    };
    tx.transaction.message.instructions[1] = {
      programId: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
      data: "D9kCuD4PTuQuyCK",
      accounts: [CARD, delivery.split],
    };
    tx.meta.preTokenBalances = [];
    tx.meta.postTokenBalances = [{ mint: CARD, owner: delivery.split, uiTokenAmount: { amount: "1" } }];
    return tx;
  };

  it("confirms a pNFT pull, sent by Token Metadata's transfer, through the pNFT handover with its rule set", async () => {
    const pnft = { standard: "pnft", address: CARD, ruleSet: FOUNDATION } as const;
    const s = paid();
    const { runner, actions, alerts, deps } = harness([s], { openPack: async () => opened("Gloom") });
    deps.chain.deliveryTransaction = async () => tokenMetadataDelivery();
    deps.chain.cardOf = async () => pnft;
    await runner.tick();
    expect(alerts).toEqual([]);
    expect(actions).toEqual([["confirm", s, { answer: 0, card: pnft, deliverySignature: DELIVERY }]]);
  });

  it("confirms a Legacy NFT pull through the Legacy handover", async () => {
    const legacy = { standard: "legacy", address: CARD, ruleSet: null } as const;
    const s = paid();
    const { runner, actions, deps } = harness([s], { openPack: async () => opened("Gloom") });
    deps.chain.deliveryTransaction = async () => tokenMetadataDelivery();
    deps.chain.cardOf = async () => legacy;
    await runner.tick();
    expect(actions).toEqual([["confirm", s, { answer: 0, card: legacy, deliverySignature: DELIVERY }]]);
  });

  it("confirms a compressed pull, sent by Bubblegum's transfer, through the compressed handover", async () => {
    const card = address(compressedDelivery.card);
    const compressed = { standard: "compressed", address: card, ruleSet: null } as const;
    const s = paid({
      address: compressedDelivery.wallet,
      ccFeePayer: compressedDelivery.feePayer,
      memo: `${compressedDelivery.memo}:open`,
    });
    const open = opened("Gloom");
    const body = open.body as { nft_address: string; nftWon: { id: string }; transactionSignature: string };
    Object.assign(body, { nft_address: card, transactionSignature: "compressed-delivery" });
    body.nftWon.id = card;
    const { runner, actions, alerts, deps } = harness([s], { openPack: async () => open });
    deps.chain.deliveryTransaction = async () => compressedDelivery.tx;
    const asked: string[] = [];
    deps.chain.cardOf = async (at) => {
      asked.push(at);
      return compressed;
    };
    await runner.tick();
    expect(alerts).toEqual([]);
    expect(asked).toEqual([card]);
    expect(actions).toEqual([
      ["confirm", s, { answer: 0, card: compressed, deliverySignature: "compressed-delivery" }],
    ]);
  });

  it("does not confirm a Card no split instruction moves, and says so", async () => {
    const { runner, actions, alerts, deps } = harness([paid()], { openPack: async () => opened("Gloom") });
    deps.chain.cardOf = async () => undefined;
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-card-unsupported"]);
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
    expect(actions).toEqual([["confirm", s, { answer: 1, card: HELD, deliverySignature: DELIVERY }]]);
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
    expect(actions).toEqual([["confirm", s, { answer: 0, card: HELD, deliverySignature: DELIVERY }]]);
  });

  it("reads a Card with no Card Name trait (as devnet Cards come) by its full metadata name", async () => {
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
    expect(actions).toEqual([["confirm", s, { answer: 0, card: HELD, deliverySignature: DELIVERY }]]);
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
      openPack: async () => opened("Gloom"),
      quote: async (seller, card) => {
        asked.push([seller, card]);
        return { status: 200, body: { quote } };
      },
    });
    await runner.tick();
    expect(asked).toEqual([[s.address, CARD]]);
    expect(actions).toEqual([["confirm", s, { answer: 1, card: HELD, deliverySignature: DELIVERY, quote }]]);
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
    expect(actions).toEqual([["releaseLateCard", s, HELD]]);
  });

  it("sends a late pNFT to the Treasury through the pNFT release, and a Card no instruction moves nowhere", async () => {
    const pnft = { standard: "pnft", address: CARD, ruleSet: FOUNDATION } as const;
    const s = split({ state: "Reimbursed", memo: MEMO });
    const { runner, actions, deps } = harness([s], { openPack: async () => opened("Gloom") });
    deps.chain.cardOf = async () => pnft;
    const where: unknown[] = [];
    deps.chain.cardAt = async (_, card) => {
      where.push(card);
      return "split";
    };
    await runner.tick();
    expect(where).toEqual([pnft]);
    expect(actions).toEqual([["releaseLateCard", s, pnft]]);

    const other = harness([split({ id: 9n, state: "Reimbursed", memo: MEMO })], {
      openPack: async () => opened("Gloom"),
    });
    other.deps.chain.cardOf = async () => undefined;
    await other.runner.tick();
    expect(other.actions).toEqual([]);
    expect(other.alerts).toEqual(["split-card-unsupported"]);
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
    expect(actions).toEqual([["releaseLateCard", s, HELD]]);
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
    expect(actions).toEqual([["releaseLateCard", s, HELD]]);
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

describe("deciding rarity and type", () => {
  const paid = (over: Partial<SplitView> = {}) =>
    split({
      state: "Paid",
      memo: MEMO,
      question: "rarity",
      cuts: [300, 2_000, 7_500],
      answers: [ANA, BEN, ANA, BEN].map((holder) => ({ price: 1n, holder, refunded: false })),
      ...over,
    });
  const record = (population: unknown): CcAnswer => ({
    status: 200,
    body: { itemName: "2023 Pikachu", population },
  });

  it("puts a PSA 10 Pikachu with 11,760 graded copies in Common, and records the count it read", async () => {
    const s = paid();
    const asked: string[] = [];
    const { runner, actions } = harness([s], {
      openPack: async () => opened("Pikachu V-Union"),
      population: async (card) => {
        asked.push(card);
        return record({ grade: "g10", gradePopulation: 11_760, totalPopulation: 80_000 });
      },
    });
    await runner.tick();
    expect(asked).toEqual([CARD]);
    expect(actions).toEqual([
      [
        "confirm",
        s,
        { answer: 0, card: HELD, deliverySignature: DELIVERY, evidence: { population: 11_760 } },
      ],
    ]);
  });

  it("decides by the cuts the split opened with, whatever the pack's stock says now", async () => {
    const s = paid({ cuts: [100, 1_000, 20_000] });
    const { runner, actions } = harness([s], {
      openPack: async () => opened("Pikachu V-Union"),
      population: async () => record({ gradePopulation: 11_760 }),
    });
    await runner.tick();
    expect(actions).toEqual([
      [
        "confirm",
        s,
        { answer: 1, card: HELD, deliverySignature: DELIVERY, evidence: { population: 11_760 } },
      ],
    ]);
  });

  it("counts a Card with no population as Rare", async () => {
    const s = paid();
    const { runner, actions } = harness([s], {
      openPack: async () => opened("Pikachu V-Union"),
      population: async () => record(null),
    });
    await runner.tick();
    expect(actions).toEqual([
      ["confirm", s, { answer: 3, card: HELD, deliverySignature: DELIVERY, evidence: { population: null } }],
    ]);
  });

  it("waits, and says so, while Collector Crypt's record of the Card cannot be read", async () => {
    const { runner, actions, alerts } = harness([paid()], {
      openPack: async () => opened("Pikachu V-Union"),
      population: async () => ({ status: 503, body: {} }),
    });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-population-unread"]);
  });

  it("does not decide a rarity split whose cuts it has no record of", async () => {
    const { runner, actions, alerts } = harness([paid({ cuts: undefined })], {
      openPack: async () => opened("Pikachu V-Union"),
      population: async () => record({ gradePopulation: 11_760 }),
    });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(alerts).toEqual(["split-unknown"]);
  });

  it("decides single or dual type from the Card's name: a Charizard is dual", async () => {
    const s = paid({ question: "types", cuts: undefined, answers: split({}).answers });
    const { runner, actions } = harness([s], { openPack: async () => opened("Full Art/Charizard Vstar") });
    await runner.tick();
    expect(actions).toEqual([["confirm", s, { answer: 1, card: HELD, deliverySignature: DELIVERY }]]);
  });

  it("decides an era from the Card's year under the split's cuts: a 2016 Venusaur EX is 2016 to 2019", async () => {
    const s = paid({
      question: "era",
      cuts: [2016, 2020],
      answers: split({}).answers.concat(split({}).answers[0] ?? []),
    });
    const { runner, actions } = harness([s], { openPack: async () => opened("Venusaur EX") });
    await runner.tick();
    expect(actions).toEqual([["confirm", s, { answer: 1, card: HELD, deliverySignature: DELIVERY }]]);
  });

  it("decides the region from the Card's Pokémon: a Pikachu is Kanto", async () => {
    const s = paid({
      question: "region",
      cuts: undefined,
      answers: split({}).answers.concat(split({}).answers[0] ?? []),
    });
    const { runner, actions } = harness([s], { openPack: async () => opened("Pikachu V-Union") });
    await runner.tick();
    expect(actions).toEqual([["confirm", s, { answer: 0, card: HELD, deliverySignature: DELIVERY }]]);
  });
});

it("refunds an existing token Split when its creator resets before the fill deadline", async () => {
  const { publishedForReset } = await import("./helpers/tokenCreator");
  const page = await publishedForReset();
  const active = split({
    machine: "pokemon_25",
    context: page.context,
    state: "Open",
    joinDeadline: NOW + 30,
    answers: [
      { price: 10n * USDC, holder: ANA, refunded: false },
      { price: 15n * USDC, refunded: false },
    ],
  });
  const { runner, actions, deps } = harness([active]);
  await runner.tick();
  expect(actions).toEqual([]);
  await page.reset();
  deps.now = () => (NOW + 31) * 1000;
  await runner.tick();
  expect(actions).toEqual([["refund", active, 0]]);
});

describe("a finished Split's outcome", () => {
  const paid = () => split({ state: "Paid", memo: MEMO });
  const wooper = { openPack: async () => opened("Paldean Wooper") };
  const CONFIRMED: Confirmation = { answer: 1, card: HELD, deliverySignature: DELIVERY, rarity: undefined };
  /** The handover lands, and the answer saying so never arrives. */
  const landsUnheard = (s: SplitView, deps: SplitRunnerDeps) => {
    const landed = new Set<string>();
    deps.chain.confirm = async (_, __, sending) => {
      const attempt = { signature: `handover-${landed.size + 1}`, lastValidBlockHeight: 100n };
      sending(attempt);
      landed.add(attempt.signature);
      Object.assign(s, { state: "Done", decided: { card: CARD, answer: 1 } });
      throw new Error("fetch failed");
    };
    deps.chain.attempt = async ({ signature }) =>
      landed.has(signature) ? { outcome: "landed" } : { outcome: "not-landed", why: "expired" };
  };

  it("stores the outcome when the handover lands, before anything closes the split", async () => {
    const s = paid();
    const { runner, actions, stored, signed } = harness([s], wooper);
    await runner.tick();
    expect(signed).toEqual([
      { view: s, signature: "handover-1", lastValidBlockHeight: 100n, confirmation: CONFIRMED },
    ]);
    expect(stored.get(s.address)).toEqual({ ...CONFIRMED, handover: "confirm-sig" });
    expect(actions.map((a) => a[0])).toEqual(["confirm"]);
  });

  it("keeps the outcome of a handover that landed with its answer lost, then closes the split", async () => {
    const s = paid();
    const { runner, actions, alerts, deps, stored } = harness([s], wooper);
    landsUnheard(s, deps);
    await runner.tick();
    expect(stored.size).toBe(0);
    expect(alerts).toEqual(["split-step-failed"]);
    await runner.tick();
    expect(stored.get(s.address)).toEqual({ ...CONFIRMED, handover: "handover-1" });
    expect(actions).toEqual([["close", s]]);
  });

  it("keeps it across a restart between the handover and the write, as one row", async () => {
    const dir = mkdtempSync(join(tmpdir(), "split-restart-"));
    try {
      const s = paid();
      const files = () => ({
        outcomes: splitOutcomes(join(dir, "outcomes.jsonl")),
        handovers: splitHandovers(join(dir, "handovers.jsonl")),
      });
      const before = harness([s], wooper);
      landsUnheard(s, before.deps);
      await createSplitRunner({ ...before.deps, ...files() }).tick();

      const after = harness([s], wooper);
      after.deps.chain.attempt = before.deps.chain.attempt;
      after.deps.chain.close = async () => {
        throw new Error("blockhash not found");
      };
      const restarted = createSplitRunner({ ...after.deps, ...files() });
      await restarted.tick();
      await restarted.tick();
      const kept = files().outcomes;
      expect(kept.all()).toHaveLength(1);
      expect(kept.byAddress(s.address)).toMatchObject({
        state: "Closed",
        outcome: { card: CARD, answer: 1, standard: "core" },
        score: { unscored: "no-page-context" },
      });
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("skips a line of the handover file it cannot read, says so, and keeps the rest", () => {
    const dir = mkdtempSync(join(tmpdir(), "split-handovers-"));
    try {
      const file = join(dir, "handovers.jsonl");
      const handover = {
        view: paid(),
        signature: "first",
        lastValidBlockHeight: 100n,
        confirmation: CONFIRMED,
      };
      writeFileSync(file, '{"view":{"address":"s"},"signat');
      splitHandovers(file).put(handover);
      const said: string[] = [];
      const read = splitHandovers(file, (event) => said.push(event));
      expect(read.all()).toEqual([
        { ...handover, confirmation: { answer: 1, card: HELD, deliverySignature: DELIVERY } },
      ]);
      expect(said).toEqual(["split-handover-unreadable"]);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("keeps the outcome of a split someone else closed before the next look, from the view it was signed on", async () => {
    const dir = mkdtempSync(join(tmpdir(), "split-closed-"));
    try {
      const s = paid();
      const live = [s];
      const { deps, actions } = harness(live, wooper);
      landsUnheard(s, deps);
      const asked: string[] = [];
      const attempt = deps.chain.attempt;
      deps.chain.attempt = async (a) => {
        asked.push(a.signature);
        return attempt(a);
      };
      const files = () => ({
        outcomes: splitOutcomes(join(dir, "outcomes.jsonl")),
        handovers: splitHandovers(join(dir, "handovers.jsonl")),
      });
      await createSplitRunner({ ...deps, ...files() }).tick();
      live.length = 0; // close_split takes any signer: Ana closed her Done split herself
      const restarted = createSplitRunner({ ...deps, ...files() });
      await restarted.tick();
      await restarted.tick();
      expect(asked).toEqual(["handover-1"]);
      expect(actions).toEqual([]);
      expect(files().outcomes.all()).toMatchObject([
        { address: s.address, id: "7", state: "Closed", outcome: { card: CARD, answer: 1 } },
      ]);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("asks once about a closed split none of whose handovers landed, and says its outcome is lost", async () => {
    const s = paid();
    const { runner, alerts, deps, stored } = harness([]);
    deps.handovers.put({ view: s, signature: "first", lastValidBlockHeight: 100n, confirmation: CONFIRMED });
    let asked = 0;
    deps.chain.attempt = async () => {
      asked++;
      return { outcome: "not-landed", why: "expired" };
    };
    await runner.tick();
    await runner.tick();
    expect(asked).toBe(1);
    expect(stored.size).toBe(0);
    expect(alerts).toEqual(["split-outcome-lost"]);
  });

  it("takes the handover that landed when a later one was signed and refused", async () => {
    const s = split({ state: "Done", decided: { card: CARD, answer: 1 } });
    const { runner, deps, stored } = harness([s]);
    deps.handovers.put({
      view: s,
      signature: "first",
      lastValidBlockHeight: 100n,
      confirmation: CONFIRMED,
    });
    deps.handovers.put({
      view: s,
      signature: "second",
      lastValidBlockHeight: 200n,
      confirmation: { ...CONFIRMED, answer: 0 },
    });
    deps.chain.attempt = async ({ signature }) =>
      signature === "first" ? { outcome: "landed" } : { outcome: "not-landed", why: "refused", err: {} };
    await runner.tick();
    expect(stored.get(s.address)).toEqual({ ...CONFIRMED, handover: "first" });
  });

  it("leaves a Done split open while a signed handover is still undecided", async () => {
    const s = split({ state: "Done" });
    const { runner, actions, alerts, deps, stored } = harness([s]);
    deps.handovers.put({
      view: s,
      signature: "first",
      lastValidBlockHeight: 100n,
      confirmation: CONFIRMED,
    });
    deps.chain.attempt = async () => ({ outcome: "unknown", seen: false });
    await runner.tick();
    expect(actions).toEqual([]);
    expect(stored.size).toBe(0);
    expect(alerts).toEqual(["split-outcome-pending"]);
  });

  it("stores the chain's own Card and Answer when no handover of this server's landed", async () => {
    const s = split({ state: "Done", decided: { card: CARD, answer: 1 } });
    const { runner, actions, stored } = harness([s]);
    await runner.tick();
    expect(stored.get(s.address)).toEqual({ card: { address: CARD }, answer: 1 });
    expect(actions).toEqual([["close", s]]);
  });

  it("stores a reimbursed split once, as reimbursed", async () => {
    const s = split({ state: "Reimbursed", memo: MEMO, decideDeadline: NOW - 8 * 86_400 });
    const { runner, stored } = harness([s]);
    await runner.tick();
    await runner.tick();
    expect([...stored]).toEqual([[s.address, undefined]]);
  });
});

describe("a finished Split's score", () => {
  const context = {
    network: "devnet",
    page: "a".repeat(32),
    mint: delivery.feePayer,
    revision: 3,
    source: "page",
  } as const;
  const view = split({ context, state: "Paid", question: "types", memo: MEMO });
  const confirmed = { answer: 1, card: HELD, deliverySignature: DELIVERY };
  it("does not score a delivered Split with a known winner and no Vault-verified value", () => {
    expect(splitScore(view, confirmed)).toEqual({ unscored: "value-unverified" });
    expect(splitScore({ ...view, state: "Done" }, { answer: 1, card: { address: CARD } })).toEqual({
      unscored: "value-unverified",
    });
  });
  it("names the page, the handover, the winner or the reimbursement that is missing", () => {
    expect(splitScore({ ...view, context: undefined }, confirmed)).toEqual({ unscored: "no-page-context" });
    expect(splitScore(view, undefined)).toEqual({ unscored: "not-delivered" });
    expect(splitScore(view, { answer: 1, card: { address: CARD } })).toEqual({ unscored: "not-delivered" });
    expect(splitScore({ ...view, memo: undefined }, confirmed)).toEqual({ unscored: "not-delivered" });
    expect(splitScore({ ...view, state: "Reimbursed" }, confirmed)).toEqual({ unscored: "reimbursed" });
    expect(splitScore({ ...view, answers: [] }, confirmed)).toEqual({ unscored: "winner-unverified" });
    expect(
      splitScore({ ...view, answers: view.answers.map((a) => ({ ...a, refunded: true })) }, confirmed),
    ).toEqual({ unscored: "winner-unverified" });
  });
});

/**
 * A Paid split on "Single or dual type?" whose escrow and Card are the ones of a Quote the Vault signed on devnet
 * (29.75 USDC at 85%), so the runner checks a real signature. The pull stated 35 dollars.
 */
describe("a Split's Vault-verified value", () => {
  const { quote } = signedQuote.response;
  const SELLER = signedQuote.request.playerAddress;
  const PULLED = address(signedQuote.request.nftAddress);
  const MINT = delivery.feePayer;
  const at = (json: unknown) =>
    JSON.parse(JSON.stringify(json).replaceAll(delivery.split, SELLER).replaceAll(CARD, PULLED));
  const context = {
    network: "devnet",
    page: "a".repeat(32),
    mint: MINT,
    revision: 3,
    source: "page",
  } as const;
  const onPage = (over: Partial<SplitView> = {}) =>
    split({
      address: SELLER,
      state: "Paid",
      question: "types",
      memo: MEMO,
      context,
      decideDeadline: quote.expiresAt + 86_400,
      ...over,
    });
  function world(s: SplitView, { stated = 35 as unknown, answer = signedQuote.response as unknown } = {}) {
    const asked: string[][] = [];
    const h = harness([s], {
      openPack: async () => {
        const reply = at(opened("Paldean Wooper"));
        return { ...reply, body: { ...reply.body, insuredValue: stated } };
      },
      quote: async (...args) => {
        asked.push(args);
        return { status: 200, body: answer };
      },
    });
    h.deps.now = () => (quote.expiresAt - 300) * 1000;
    h.deps.chain.cardOf = async () => ({ ...HELD, address: PULLED });
    h.deps.chain.deliveryTransaction = async () => at(delivery.transaction);
    const dir = mkdtempSync(join(tmpdir(), "split-value-"));
    onTestFinished(() => rmSync(dir, { recursive: true }));
    const files = () => ({
      outcomes: splitOutcomes(join(dir, "outcomes.jsonl")),
      handovers: splitHandovers(join(dir, "handovers.jsonl")),
    });
    const run = () => createSplitRunner({ ...h.deps, ...files() });
    const score = () => files().outcomes.byAddress(SELLER)?.score;
    return { ...h, asked, run, score };
  }
  const SCORED = {
    scored: {
      mint: MINT,
      winner: BEN,
      insuredValueCents: 3_500,
      order: ANSWER_MEMO,
      delivery: DELIVERY,
      handover: "confirm-sig",
    },
  };

  it("scores a stock question's Split from the Quote the Vault signed for the Card the split holds", async () => {
    const w = world(onPage());
    await w.run().tick();
    expect(w.asked).toEqual([[SELLER, PULLED]]);
    expect(w.actions.map((a) => a[0])).toEqual(["confirm"]);
    expect(w.score()).toEqual(SCORED);
  });

  it.each<[string, { stated?: unknown; answer?: unknown; over?: Partial<SplitView>; now?: number }, string]>([
    ["the pull stated another value", { stated: 36 }, "price-differs"],
    ["the pull stated none", { stated: null }, "no-stated-value"],
    ["the Pack's buyback share is another", { over: { buybackBps: 9_000 } }, "price-differs"],
    [
      "the price was raised after signing",
      { answer: { quote: { ...quote, price: "30600000" } } },
      "not-for-this",
    ],
    ["the Quote has expired", { now: quote.expiresAt }, "expired"],
    ["the Vault gave no Quote", { answer: { success: false, error: "not eligible" } }, "not eligible"],
  ])("hands the Card over unscored when %s", async (_, { over, now, ...reply }, reason) => {
    const w = world(onPage(over), { stated: 35, ...reply });
    if (now) w.deps.now = () => now * 1000;
    const said: unknown[] = [];
    w.deps.alert = (event, detail) => said.push([event, detail?.reason]);
    await w.run().tick();
    expect(w.actions.map((a) => a[0])).toEqual(["confirm"]);
    expect(said).toEqual([["split-value-unverified", expect.stringContaining(reason)]]);
    expect(w.score()).toEqual({ unscored: "value-unverified" });
  });

  it("does not take a Quote another key signed, or one whose policy cannot be read", async () => {
    const other = new Uint8Array(Buffer.from(policy.data, "base64"));
    other[72] ^= 1;
    for (const policyData of [other, null]) {
      const w = world(onPage());
      const read = await w.deps.chain.quotePolicy();
      w.deps.chain.quotePolicy = async () => ({ ...read, policyData });
      await w.run().tick();
      expect(w.score()).toEqual({ unscored: "value-unverified" });
    }
  });

  it("hands the Card over when the Vault cannot be reached for the Quote", async () => {
    const w = world(onPage());
    w.deps.cc.quote = async () => {
      throw new Error("timeout");
    };
    await w.run().tick();
    expect(w.actions.map((a) => a[0])).toEqual(["confirm"]);
    expect(w.score()).toEqual({ unscored: "value-unverified" });
  });

  it("waits two minutes for the winner's token, then hands the Card over and counts it for nobody", async () => {
    const s = onPage();
    const unread = { ...s, answers: s.answers.map((a) => ({ ...a, tokenUnread: true })) };
    const w = world(unread);
    let now = w.deps.now();
    w.deps.now = () => now;
    const said: string[] = [];
    w.deps.alert = (event) => said.push(event);
    const runner = w.run();
    await runner.tick();
    now += 119_000;
    await runner.tick();
    expect(w.actions).toEqual([]);
    now += 1_000;
    await runner.tick();
    expect(w.actions.map((a) => a[0])).toEqual(["confirm"]);
    expect(said).toEqual(["split-seat-token-unread"]);
    expect(w.score()).toEqual({ unscored: "seat-token-unread" });
  });

  it("waits as long for the winner's token before it closes a handed-over split it has no record of", async () => {
    const s = onPage({ state: "Done", decided: { card: CARD, answer: 1 } });
    const w = world({ ...s, answers: s.answers.map((a) => ({ ...a, tokenUnread: true })) });
    let now = w.deps.now();
    w.deps.now = () => now;
    const runner = w.run();
    await runner.tick();
    expect(w.actions).toEqual([]);
    now += 120_000;
    await runner.tick();
    expect(w.actions.map((a) => a[0])).toEqual(["close"]);
  });

  it("hands the Card over at once when the wait could reach the last deadline", async () => {
    const s = onPage();
    const w = world({ ...s, answers: s.answers.map((a) => ({ ...a, tokenUnread: true })) });
    Object.assign(w.deps, { now: () => (s.decideDeadline - 200) * 1000 });
    await w.run().tick();
    expect(w.actions.map((a) => a[0])).toEqual(["confirm"]);
  });

  it("asks for no Quote for a split opened without a token page", async () => {
    const w = world(onPage({ context: undefined }));
    await w.run().tick();
    expect(w.asked).toEqual([]);
    expect(w.score()).toEqual({ unscored: "no-page-context" });
  });

  it("keeps the value through a lost handover answer and a restart, without asking the Vault again", async () => {
    const s = onPage();
    const w = world(s);
    w.deps.chain.confirm = async (_, __, sending) => {
      sending({ signature: "landed", lastValidBlockHeight: 100n });
      Object.assign(s, { state: "Done", decided: { card: PULLED, answer: 1 } });
      throw new Error("fetch failed");
    };
    w.deps.chain.attempt = async () => ({ outcome: "landed" });
    await w.run().tick();
    expect(w.score()).toBeUndefined();
    w.deps.now = () => (quote.expiresAt + 3_600) * 1000;
    await w.run().tick();
    expect(w.asked).toHaveLength(1);
    expect(w.score()).toEqual({ scored: { ...SCORED.scored, handover: "landed" } });
  });

  it("keeps the value of a handover that never landed for the one that does, even with the Vault away", async () => {
    const w = world(onPage());
    const lands = w.deps.chain.confirm;
    w.deps.chain.confirm = async (_, __, sending) => {
      sending({ signature: "expired", lastValidBlockHeight: 100n });
      throw new Error("blockhash expired");
    };
    await w.run().tick();
    w.deps.chain.confirm = lands;
    w.deps.cc.quote = async () => {
      throw new Error("timeout");
    };
    await w.run().tick();
    expect(w.score()).toEqual(SCORED);
  });

  it("hands the Card over after ten seconds when the Vault never answers", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const w = world(onPage());
    w.deps.cc.quote = () => new Promise(() => {});
    const tick = w.run().tick();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(w.actions).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    await tick;
    expect(w.actions.map((a) => a[0])).toEqual(["confirm"]);
    expect(w.score()).toEqual({ unscored: "value-unverified" });
  });
});
