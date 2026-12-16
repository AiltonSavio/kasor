import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendTransactionMessageInstruction,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { expect, it, onTestFinished } from "vitest";
import { transactionSignature } from "@/lib/chain";
import {
  issuedTransactions,
  type SwapAttemptChain,
  settleAttempt,
} from "@/server/checkout/issuedTransaction";
import type { CheckoutSwaps } from "@/server/checkout/routes";
import { openCheckoutStore, type PublicSession } from "@/server/checkout/store";
import { MEMO, newPlayer, signAs } from "./support/packs";

const finalized = { confirmationStatus: "finalized", err: null };
const confirmed = { confirmationStatus: "confirmed", err: null };
type Seen = Awaited<ReturnType<SwapAttemptChain["status"]>>;

async function checkout() {
  const dir = mkdtempSync(join(tmpdir(), "issued-"));
  const store = openCheckoutStore({ network: "devnet", file: join(dir, "checkout.sqlite") });
  onTestFinished(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const ana = await newPlayer();
  const wallet = ana.address;
  const clock = { time: 1000, height: 50n };
  const now = () => clock.time;
  const sold = (id: string, signature: string) => {
    const session = store.openPublic(
      { id, wallet, destination: "FROG", source: "direct", packs: ["pack"], secretHash: "hash" },
      now(),
    );
    expect(store.end(session, "sold", now(), { signature, amount: 31_000_000n, slot: 10n })).toBe(true);
  };
  sold("ana", "sale");
  const current = () => store.get("ana") as PublicSession;
  const wire = (memo: number) =>
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(wallet, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          {
            blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash,
            lastValidBlockHeight: 100n,
          },
          m,
        ),
      (m) => appendTransactionMessageInstruction({ programAddress: MEMO, data: Uint8Array.of(memo) }, m),
      (m) => Buffer.from(getTransactionEncoder().encode(compileTransaction(m))),
    );
  const sent: { bytes: string; stored?: string | null }[] = [];
  const swaps: CheckoutSwaps = {
    balance: async () => 31_000_000n,
    issue: async () => ({
      transaction: wire(1),
      validUntil: 100n,
      outAmount: 41n,
      minOut: 40n,
      impact: 0,
      feeLamports: 5000,
    }),
    send: async (bytes) => {
      sent.push({ bytes: Buffer.from(bytes).toString("base64"), stored: current().pendingSwap?.bytes });
      throw new Error("lost answer");
    },
  };
  const answers: Seen[] = [];
  const outcomes: string[] = [];
  const chain = {
    blockHeight: async () => clock.height,
    attempt: (signature: string, until: bigint) =>
      settleAttempt(signature, until, {
        status: async () => answers.shift() ?? null,
        finalizedHeight: async () => clock.height,
      }).then((outcome) => {
        outcomes.push(outcome);
        return outcome;
      }),
  };
  const lifecycle = issuedTransactions({ store, now, chain, swaps });
  const load = async () => {
    const s = current();
    if (!s.depositToken || s.saleAmount === null) throw new Error("missing sale");
    return { s: { ...s, depositToken: s.depositToken, saleAmount: s.saleAmount }, chain, swaps };
  };
  const issue = async () => {
    const result = await lifecycle.issue(load);
    if ("code" in result) throw new Error(result.code);
    return signAs(ana, result.transaction);
  };
  const accept = (signed: string) => lifecycle.accept(load, signed);
  const settle = () => lifecycle.settle(current(), async () => ({ amount: 41n, decimals: 6 }));
  return {
    current,
    sold,
    clock,
    store,
    sent,
    answers,
    chain,
    outcomes,
    issue,
    accept,
    settle,
    different: () => signAs(ana, wire(2).toString("base64")),
  };
}

it("stores the signed copy before sending and resends those bytes after a lost answer", async () => {
  const w = await checkout();
  const signed = await w.issue();
  expect(w.current().issuedSwap).toMatchObject({ inAmount: 31_000_000n, validUntil: 100n });
  await w.accept(signed);
  const send = { bytes: signed, stored: signed };
  expect(w.sent).toEqual([send]);
  await w.settle();
  expect(w.sent).toEqual([send, send]);
});

it("refuses a different message signed by the same wallet", async () => {
  const w = await checkout();
  await w.issue();
  expect(await w.accept(await w.different())).toMatchObject({ code: "SWAP_NOT_ISSUED" });
  expect(w.sent).toEqual([]);
});

it("refuses a signature already used for a sale", async () => {
  const w = await checkout();
  const signed = await w.issue();
  w.sold("ben", transactionSignature(Buffer.from(signed, "base64")));
  expect(await w.accept(signed)).toMatchObject({ code: "SWAP_USED" });
  expect(w.sent).toEqual([]);
});

it("refuses a minute-old quote even while its blockhash is live", async () => {
  const w = await checkout();
  const signed = await w.issue();
  w.clock.time += 60_000;
  expect(await w.accept(signed)).toMatchObject({ code: "SWAP_EXPIRED" });
  expect(w.sent).toEqual([]);
});

it("answers a lost write like a second ask after a competing quote wins", async () => {
  const w = await checkout();
  const signed = await w.issue();
  const racing = w.accept(signed);
  const s = w.current();
  if (!s.issuedSwap) throw new Error("missing quote");
  expect(w.store.issueSwap(s, { ...s.issuedSwap, messageHash: "replacement" }, w.clock.time)).toBe(true);
  expect(await racing).toEqual(await w.accept(signed));
  expect(await racing).toMatchObject({ code: "SWAP_NOT_ISSUED" });
  expect(w.sent).toEqual([]);
});

it("keeps the pending session without resending when the chain throws synchronously", async () => {
  const w = await checkout();
  await w.accept(await w.issue());
  const before = w.current();
  expect(before.pendingSwap).toBeTruthy();
  w.chain.attempt = () => {
    throw new Error("chain unavailable");
  };
  expect(await w.settle()).toEqual(before);
  expect(w.current()).toEqual(before);
  expect(w.sent).toHaveLength(1);
});

it.each([
  ["finalized success", [finalized], 10n, "landed"],
  ["finalized failure", [{ ...finalized, err: "failed" }], 10n, "refused"],
  ["confirmed failure", [{ ...confirmed, err: "failed" }], 10n, "unknown"],
  ["confirmed success", [confirmed], 10n, "unknown"],
  ["unseen within its blockhash's life", [null], 100n, "unknown"],
  ["unseen twice after expiry", [null, null], 101n, "expired"],
  ["finalized on the second read", [null, finalized], 101n, "landed"],
] as const)("%s", async (_what, answers, height, outcome) => {
  const w = await checkout();
  await w.accept(await w.issue());
  const pending = w.current().pendingSwap;
  expect(pending).toBeTruthy();
  w.answers.push(...answers);
  w.clock.height = height;
  const after = await w.settle();
  expect(w.outcomes).toEqual([outcome]);
  expect(after.pendingSwap).toEqual(outcome === "unknown" ? pending : null);
  expect(after.swap).toEqual(
    outcome === "landed" ? { signature: pending?.signature, mint: "FROG", amount: 41n, decimals: 6 } : null,
  );
  if (outcome === "expired" || outcome === "refused") expect(after.issuedSwap).toBeNull();
});
