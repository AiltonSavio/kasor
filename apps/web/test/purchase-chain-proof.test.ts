import { describe, expect, it } from "vitest";
import { checkDelivery } from "@/server/purchases/delivery";
import { type Block, findOrigin, type ProofRpc, proveExpiry } from "@/server/purchases/expiryProof";
import sends from "./fixtures/card-sends-e2.json";
import compressed from "./fixtures/cnft-delivery-devnet.json";

const PAYMENT = "payment-signature";

function chain(slots: number[], firstHeight = 5000) {
  const blocks = new Map<number, Block>();
  let previous: Block | undefined;
  for (const [i, slot] of slots.entries()) {
    const block: Block = {
      slot,
      blockhash: `hash-${slot}`,
      previousBlockhash: previous?.blockhash ?? "genesis",
      parentSlot: previous?.slot ?? slot - 1,
      blockHeight: firstHeight + i,
      signatures: [`other-${slot}-a`, `other-${slot}-b`],
    };
    blocks.set(slot, block);
    previous = block;
  }
  return blocks;
}

function rpcOver(blocks: Map<number, Block>, extra: Partial<ProofRpc> = {}): ProofRpc & { calls: number } {
  const tip = Math.max(...blocks.keys());
  const rpc = {
    host: "test-rpc",
    calls: 0,
    async finalizedSlot() {
      rpc.calls++;
      return tip;
    },
    async blocks(from: number, to: number) {
      rpc.calls++;
      return [...blocks.keys()].filter((s) => s >= from && s <= to).sort((a, b) => a - b);
    },
    async block(slot: number, withSignatures: boolean) {
      rpc.calls++;
      const b = blocks.get(slot);
      if (!b) return undefined;
      return withSignatures ? b : { ...b, signatures: undefined };
    },
    ...extra,
  };
  return rpc;
}

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
const slots = [990, 995, 1000, ...range(1001, 215).filter((s) => s % 17 !== 0)];
const payment = { signature: PAYMENT, blockhash: "hash-1000", originSlot: 1000 };

describe("finding the origin block", () => {
  it("walks back from the hint through skipped slots to the block with the payment's hash", async () => {
    const rpc = rpcOver(chain(slots));
    expect(await findOrigin(rpc, "hash-1000", 1012)).toBe(1000);
  });

  it("gives up after its budget and says so with undefined", async () => {
    const rpc = rpcOver(chain(slots));
    expect(await findOrigin(rpc, "hash-not-there", 1100, 50)).toBeUndefined();
  });
});

describe("the Expiry proof", () => {
  it("proves a payment expired: origin on the finalized chain, 161 linked blocks, the signature in none", async () => {
    const rpc = rpcOver(chain(slots));
    const result = await proveExpiry(rpc, payment);
    expect(result).toMatchObject({
      verdict: "expired",
      proof: { kind: "run", originSlot: 1000, rpc: "test-rpc" },
    });
    if (result.verdict === "expired") {
      const last = chain(slots).get(result.proof.lastSlot);
      expect(last?.blockHeight).toBe(5002 + 161);
      expect(result.proof.lastHash).toBe(last?.blockhash);
    }
  });

  it("finds a payment the status index missed, and says where it landed", async () => {
    const blocks = chain(slots);
    (blocks.get(1050) as Block).signatures = ["x", PAYMENT];
    expect(await proveExpiry(rpcOver(blocks), payment)).toMatchObject({ verdict: "landed", slot: 1050 });
  });

  it("is unknown while the finalized chain has not passed 161 blocks after the origin", async () => {
    const short = slots.filter((s) => s <= 1100);
    expect(await proveExpiry(rpcOver(chain(short)), payment)).toMatchObject({ verdict: "unknown" });
  });

  it("is unknown without a recorded origin", async () => {
    const result = await proveExpiry(rpcOver(chain(slots)), { ...payment, originSlot: null });
    expect(result).toMatchObject({ verdict: "unknown" });
  });

  const broken: [string, (blocks: Map<number, Block>) => Partial<ProofRpc> | undefined][] = [
    [
      "a block the RPC does not return",
      (blocks) => ({
        block: async (slot, sigs) => (slot === 1080 ? undefined : sigs ? blocks.get(slot) : blocks.get(slot)),
      }),
    ],
    [
      "a block left out of the list (the next one's parent does not match)",
      (blocks) => ({
        blocks: async (from, to) =>
          [...blocks.keys()].filter((s) => s >= from && s <= to && s !== 1060).sort((a, b) => a - b),
      }),
    ],
    [
      "a block whose previous hash does not match",
      (blocks) => {
        (blocks.get(1070) as Block).previousBlockhash = "something-else";
        return undefined;
      },
    ],
    [
      "a block with no height",
      (blocks) => {
        (blocks.get(1040) as Block).blockHeight = null;
        return undefined;
      },
    ],
    [
      "a block with no signature list",
      (blocks) => {
        (blocks.get(1040) as Block).signatures = undefined;
        return undefined;
      },
    ],
    ["an RPC that throws", () => ({ blocks: async () => Promise.reject(new Error("503")) })],
  ];
  it.each(broken)("is unknown with %s", async (_name, breakIt) => {
    const blocks = chain(slots);
    const extra = breakIt(blocks);
    expect(await proveExpiry(rpcOver(blocks, extra ?? {}), payment)).toMatchObject({ verdict: "unknown" });
  });

  it("proves an orphaned origin when the finalized chain skipped that slot and its neighbours are linked", async () => {
    const without = slots.filter((s) => s !== 1004);
    const result = await proveExpiry(rpcOver(chain(without)), {
      ...payment,
      blockhash: "hash-of-a-lost-block",
      originSlot: 1004,
    });
    expect(result).toMatchObject({ verdict: "expired", proof: { kind: "orphan", originSlot: 1004 } });
  });

  it("proves an orphaned origin when the finalized chain has another block at that slot", async () => {
    const result = await proveExpiry(rpcOver(chain(slots)), {
      ...payment,
      blockhash: "hash-of-a-lost-block",
      originSlot: 1004,
    });
    expect(result).toMatchObject({ verdict: "expired", proof: { kind: "orphan", originSlot: 1004 } });
  });

  it("S5: does not call an origin orphaned from a block that came without its height", async () => {
    const blocks = chain(slots);
    (blocks.get(1004) as Block).blockHeight = null;
    const result = await proveExpiry(rpcOver(blocks), {
      ...payment,
      blockhash: "hash-of-a-lost-block",
      originSlot: 1004,
    });
    expect(result).toMatchObject({ verdict: "unknown" });
  });

  it("does not call an origin orphaned because the RPC merely lacks the block", async () => {
    const blocks = chain(slots.filter((s) => s !== 1004));
    (blocks.get(1005) as Block).previousBlockhash = "hash-1004";
    (blocks.get(1005) as Block).parentSlot = 1004;
    const result = await proveExpiry(rpcOver(blocks), {
      ...payment,
      blockhash: "hash-1004",
      originSlot: 1004,
    });
    expect(result).toMatchObject({ verdict: "unknown" });
  });

  it("is unknown while the finalized chain has not reached the origin's slot", async () => {
    const result = await proveExpiry(rpcOver(chain(slots)), { ...payment, originSlot: 5000 });
    expect(result).toMatchObject({ verdict: "unknown" });
  });
});

describe("a Card's delivery, as the chain has it (E2)", () => {
  const core = sends.sends.filter((s) => s.kind === "core");
  const pnft = sends.sends.find((s) => s.kind === "pnft") as (typeof sends.sends)[number];
  const expectFor = (s: (typeof sends.sends)[number]) => ({
    memo: s.memo,
    card: s.card,
    wallet: s.wallet,
    feePayer: sends.feePayer,
  });

  it.each(sends.sends)("accepts the captured $kind delivery for its own Purchase", (send) => {
    expect(checkDelivery(send.tx, expectFor(send))).toEqual({ ok: true, slot: send.tx.slot });
  });

  it("refuses a real delivery offered for another Purchase, Card or wallet", () => {
    const [a, b] = core as [(typeof core)[number], (typeof core)[number]];
    expect(checkDelivery(a.tx, { ...expectFor(a), memo: b.memo })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/memo/),
    });
    expect(checkDelivery(a.tx, { ...expectFor(a), card: b.card })).toMatchObject({ ok: false });
    expect(checkDelivery(a.tx, { ...expectFor(a), wallet: pnft.wallet })).toMatchObject({ ok: false });
    expect(checkDelivery(pnft.tx, { ...expectFor(pnft), wallet: a.wallet })).toMatchObject({ ok: false });
    expect(checkDelivery(pnft.tx, { ...expectFor(pnft), card: a.card })).toMatchObject({ ok: false });
    expect(checkDelivery(a.tx, { ...expectFor(a), feePayer: a.wallet })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/signed/),
    });
  });

  it("refuses a memo that only starts like this Purchase's", () => {
    const a = core[0] as (typeof core)[number];
    expect(checkDelivery(a.tx, { ...expectFor(a), memo: a.memo.slice(0, -1) })).toMatchObject({ ok: false });
  });

  it("refuses a delivery that failed", () => {
    const a = structuredClone(core[0] as (typeof core)[number]);
    (a.tx.meta as { err: unknown }).err = { InstructionError: [1, "Custom"] };
    expect(checkDelivery(a.tx, expectFor(a))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/failed/),
    });
  });

  it("holds any other shape for a person: two memos, two transfers, a missing instruction", () => {
    const a = core[0] as (typeof core)[number];
    const ixs = a.tx.transaction.message.instructions;
    for (const changed of [
      [...ixs, ixs[2]],
      [ixs[0], ixs[1], ixs[1], ixs[2], ixs[3]],
      [ixs[0], ixs[1], ixs[3]],
    ]) {
      const tx = structuredClone(a.tx);
      (tx.transaction.message as { instructions: unknown[] }).instructions = changed;
      expect(checkDelivery(tx, expectFor(a))).toMatchObject({ ok: false, unknownShape: true });
    }
  });

  it("refuses nothing-shaped input without throwing", () => {
    expect(checkDelivery(null, expectFor(core[0] as (typeof core)[number]))).toMatchObject({ ok: false });
    expect(checkDelivery({}, expectFor(core[0] as (typeof core)[number]))).toMatchObject({ ok: false });
  });
});

describe("a compressed Card's delivery, as the chain has it", () => {
  const expected = {
    memo: compressed.memo,
    card: compressed.card,
    wallet: compressed.wallet,
    feePayer: compressed.feePayer,
  };
  const transferOf = (tx: typeof compressed.tx) =>
    tx.transaction.message.instructions[1] as { accounts: string[]; data: string };

  it("accepts the captured Bubblegum transfer for its own Purchase: the Card is the tree's leaf the transfer names", () => {
    expect(checkDelivery(compressed.tx, expected)).toEqual({ ok: true, slot: compressed.tx.slot });
  });

  it("refuses it for another Card, wallet or Purchase", () => {
    const core = sends.sends[0] as (typeof sends.sends)[number];
    expect(checkDelivery(compressed.tx, { ...expected, card: core.card })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/another Card/),
    });
    expect(checkDelivery(compressed.tx, { ...expected, wallet: core.wallet })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/new owner/),
    });
    expect(checkDelivery(compressed.tx, { ...expected, memo: core.memo })).toMatchObject({ ok: false });
  });

  it("refuses the same leaf number in another tree", () => {
    const tx = structuredClone(compressed.tx);
    transferOf(tx).accounts[6] = compressed.feePayer;
    expect(checkDelivery(tx, expected)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/another Card/),
    });
  });

  it("refuses a Bubblegum transfer it cannot decode without throwing", () => {
    for (const [at, value] of [
      [6, "not an address"],
      [-1, "0OIl"],
    ] as const) {
      const tx = structuredClone(compressed.tx);
      if (at === -1) transferOf(tx).data = value;
      else transferOf(tx).accounts[at] = value;
      expect(checkDelivery(tx, expected)).toMatchObject({ ok: false, unknownShape: true });
    }
  });

  it("holds any other Bubblegum instruction for a person", () => {
    const tx = structuredClone(compressed.tx);
    transferOf(tx).data = "3QJmV3qfvL9SuYo34YihAf";
    expect(checkDelivery(tx, expected)).toMatchObject({ ok: false, unknownShape: true });
  });
});
