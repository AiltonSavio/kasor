import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AccountRole,
  type Address,
  appendTransactionMessageInstruction,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { expect, it, onTestFinished, vi } from "vitest";
import { transactionSignature } from "@/lib/chain";
import type { Network } from "@/lib/config";
import { COMPUTE_BUDGET, computeBudgetInstruction } from "@/lib/tokenSwap";
import {
  issuedTransactions,
  type SwapAttemptChain,
  settleAttempt,
} from "@/server/checkout/issuedTransaction";
import { logMessageMismatch } from "@/server/checkout/messageMismatch";
import type { CheckoutSwaps } from "@/server/checkout/routes";
import { openCheckoutStore, type PublicSession } from "@/server/checkout/store";
import { LIGHTHOUSE } from "@/server/checkout/walletAdditions";
import { MEMO, newPlayer, signAs } from "./support/packs";

const finalized = { confirmationStatus: "finalized", err: null };
const confirmed = { confirmationStatus: "confirmed", err: null };
type Seen = Awaited<ReturnType<SwapAttemptChain["status"]>>;

async function checkout(start: "sold" | "card" | "usdc" = "sold", network: Network = "devnet") {
  const dir = mkdtempSync(join(tmpdir(), "issued-"));
  const store = openCheckoutStore({ network, file: join(dir, "checkout.sqlite") });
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
  if (start === "sold") sold("ana", "sale");
  else
    store.openPublic(
      {
        id: "ana",
        wallet,
        destination: start === "card" ? "FROG" : null,
        source: "direct",
        packs: ["pack"],
        secretHash: "hash",
      },
      now(),
    );
  const current = () => store.get("ana") as PublicSession;
  const wire = (memo: number, price = 1n, guarded = false) =>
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
      (m) => appendTransactionMessageInstruction(computeBudgetInstruction(3, price), m),
      (m) => appendTransactionMessageInstruction({ programAddress: MEMO, data: Uint8Array.of(memo) }, m),
      (m) =>
        guarded
          ? appendTransactionMessageInstruction(
              {
                programAddress: LIGHTHOUSE as Address,
                accounts: [{ address: wallet, role: AccountRole.READONLY }],
                data: Uint8Array.of(6, 5, 0),
              },
              m,
            )
          : m,
      (m) => Buffer.from(getTransactionEncoder().encode(compileTransaction(m))),
    );
  const fees: number[] = [];
  const sent: { bytes: string; stored?: string | null }[] = [];
  const swaps: CheckoutSwaps = {
    balance: async () => 31_000_000n,
    sol: async (_wallet, _bytes, fee) => {
      fees.push(fee);
      return { balance: 1_000_000, need: fee };
    },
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
  let approvalId: string | undefined;
  const issue = async () => {
    const result = await lifecycle.issue(load);
    if ("code" in result) throw new Error(result.code);
    approvalId = result.approvalId;
    return signAs(ana, result.transaction);
  };
  const accept = (signed: string) => lifecycle.accept(load, signed, approvalId);
  /** A press from a tab older than approval ids. */
  const acceptWithoutId = (signed: string) => lifecycle.accept(load, signed);
  const settle = () => lifecycle.settle(current(), async () => ({ amount: 41n, decimals: 6 }));
  return {
    lifecycle,
    swaps,
    sign: (transaction: string) => signAs(ana, transaction),
    current,
    sold,
    clock,
    store,
    sent,
    fees,
    answers,
    chain,
    outcomes,
    issue,
    accept,
    acceptWithoutId,
    settle,
    guarded: () => signAs(ana, wire(1, 40_000n, true).toString("base64")),
    overpriced: () => signAs(ana, wire(1, 10_000_000n).toString("base64")),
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

it("refuses a different message signed by the same wallet, and says the wallet changed it", async () => {
  const w = await checkout();
  await w.issue();
  expect(await w.accept(await w.different())).toMatchObject({
    code: "WALLET_CHANGED",
    error: "Your wallet changed this swap before signing it, so Kasor did not send it. No swap was made.",
  });
  expect(w.sent).toEqual([]);
  expect(w.current().issuedSwap).toBeNull();
});

it("says the wallet changed a swap pressed without an approval id, and asks for a fresh quote for another one", async () => {
  const w = await checkout();
  await w.issue();
  expect(await w.acceptWithoutId(await w.overpriced())).toMatchObject({
    code: "WALLET_CHANGED",
    error: "Your wallet changed this swap before signing it, so Kasor did not send it. No swap was made.",
  });
  expect(await w.acceptWithoutId(await w.different())).toMatchObject({ code: "SWAP_NOT_ISSUED" });
  expect(w.sent).toEqual([]);
});

it("refuses a guard's assertion on devnet, where the guard program can still be upgraded", async () => {
  const w = await checkout();
  await w.issue();
  expect(await w.accept(await w.guarded())).toMatchObject({ code: "WALLET_CHANGED" });
  expect(w.sent).toEqual([]);
});

it.each(["SALE", "SWAP"])(
  "keeps and sends the wallet's own bytes when it raised the fee and appended an assertion to the %s",
  async (kind) => {
    const w = kind === "SALE" ? await combined("mainnet") : await checkout("sold", "mainnet");
    if (kind === "SWAP") await w.issue();
    const signed = await w.guarded();
    w.fees.length = 0;
    expect(await w.accept(signed)).not.toHaveProperty("code");
    // Neither message sets a unit limit: 40,000 micro-lamports a unit over at most 200,000 units for each of the
    // signed three instructions, against the issued one micro-lamport's least of nothing.
    expect(w.fees).toEqual([5000 + 24_000]);
    expect(w.sent).toEqual([{ bytes: signed, stored: signed }]);
    expect(w.current().pendingSwap).toMatchObject({
      signature: transactionSignature(Buffer.from(signed, "base64")),
      bytes: signed,
    });
    await (kind === "SALE" ? w.lifecycle.settleSale(w.current(), async () => undefined) : w.settle());
    expect(w.sent).toEqual([
      { bytes: signed, stored: signed },
      { bytes: signed, stored: signed },
    ]);
  },
);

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
  expect(await w.accept(signed)).toMatchObject({ code: "APPROVAL_EXPIRED" });
  expect(w.sent).toEqual([]);
});

it("answers a lost write like a second ask after a competing quote wins", async () => {
  const w = await checkout();
  const signed = await w.issue();
  const racing = w.accept(signed);
  const s = w.current();
  if (!s.issuedSwap) throw new Error("missing quote");
  expect(
    w.store.issueSwap(
      s,
      { ...s.issuedSwap, messageHash: "replacement", approval: { id: "another", handedAt: w.clock.time } },
      w.clock.time,
    ),
  ).toBe(true);
  expect(await w.accept(signed)).toMatchObject({ code: "APPROVAL_EXPIRED" });
  expect(await racing).toMatchObject({ code: "APPROVAL_EXPIRED" });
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

async function combined(network: Network = "devnet") {
  const w = await checkout("card", network);
  const load = async () => ({ s: w.current() });
  const prepare = async ({ s }: { s: PublicSession }) => {
    if (!s.depositToken || s.ended) throw new Error("Card already sold");
    const mint = s.depositToken;
    return {
      s: { ...s, depositToken: mint },
      swaps: w.swaps,
      chain: w.chain,
      card: "card",
      issueSale: async () => ({
        ...(await w.swaps.issue({ wallet: s.wallet, mint, usdc: 31_000_000n })),
        sale: 31_000_000n,
        quoteExpiresAt: 11,
      }),
    };
  };
  const quote = await w.lifecycle.issueSale(async () => prepare(await load()));
  if ("code" in quote) throw new Error(quote.code);
  const signed = await w.sign(quote.transaction);
  const accept = (bytes = signed) => w.lifecycle.acceptSale(load, prepare, bytes, quote.approvalId);
  return { ...w, signed, accept, quote };
}

it("issues against the Card and respects the buyback Quote's shorter lifetime", async () => {
  const w = await combined();
  expect(w.current().saleAmount).toBeNull();
  expect(w.quote.quote.validForSecs).toBe(10);
  const other = await combined();
  expect(await other.accept(await other.different())).toMatchObject({
    code: "WALLET_CHANGED",
    error: "Your wallet changed this sale before signing it, so Kasor did not send it. Nothing was sold.",
  });
  w.clock.time = 11_000;
  expect(await w.accept()).toMatchObject({ code: "APPROVAL_EXPIRED" });
  expect(w.sent).toEqual([]);
});

it("keeps one signed sale, resends it and recognizes a repeat even after finalization", async () => {
  const w = await combined();
  await w.accept();
  await w.accept();
  const send = { bytes: w.signed, stored: w.signed };
  expect(w.sent).toEqual([send]);
  const settle = () =>
    w.lifecycle.settleSale(w.current(), async () => ({ amount: 41n, decimals: 6, slot: 99n }));
  await settle();
  expect(w.sent).toEqual([send, send]);
  w.answers.push(finalized);
  const signature = w.current().pendingSwap?.signature;
  expect(await settle()).toMatchObject({
    ended: "sold",
    saleSignature: signature,
    saleSlot: 99n,
    saleAmount: 31_000_000n,
    swap: { signature, amount: 41n },
  });
  expect(await w.accept()).toMatchObject({ done: true, session: { s: w.current() } });
  expect(w.sent).toHaveLength(2);
});

it.each(["failed", "unverified", "expired"])(
  "leaves the sale unrecorded when the combined transaction is %s",
  async (outcome) => {
    const w = await combined();
    const issued = w.current().issuedSwap;
    expect(issued?.sale).toBeDefined();
    await w.accept();
    if (outcome === "expired") w.clock.height = 101n;
    else w.answers.push(finalized);
    const after = await w.lifecycle.settleSale(w.current(), async () => {
      if (outcome === "expired") throw new Error("nothing landed");
      return outcome === "failed" ? { failed: true } : { reason: "no token received" };
    });
    expect(after).toMatchObject({ ended: null, saleSignature: null, swap: null, pendingSwap: null });
    if (outcome === "unverified") {
      expect(after.issuedSwap).toEqual(issued);
      expect(after.unverifiedSwap).toEqual({
        signature: transactionSignature(Buffer.from(w.signed, "base64")),
        reason: "no token received",
      });
    } else {
      expect(after.issuedSwap).toBeNull();
      expect(after.unverifiedSwap).toBeNull();
    }
  },
);

it("keeps the finalized reported sale when the separate swap expires unseen", async () => {
  const w = await checkout("card");
  w.store.saleReported(w.current(), { signature: "sale", validUntil: null, bytes: null }, w.clock.time);
  await w.lifecycle.settleReported(
    w.current(),
    async () => ({ amount: 31_000_000n, slot: 10n }),
    async () => true,
  );
  await w.accept(await w.issue());
  w.clock.height = 101n;
  expect(await w.settle()).toMatchObject({
    ended: "sold",
    saleSignature: "sale",
    saleSlot: 10n,
    swap: null,
    pendingSwap: null,
  });
});

it("bounds a report on a later read and clears it only after it cannot land, without swaps or a destination", async () => {
  const w = await checkout("usdc");
  const lifecycle = issuedTransactions({ store: w.store, now: () => w.clock.time, chain: w.chain });
  const height = w.chain.blockHeight;
  w.chain.blockHeight = async () => {
    throw new Error("height unavailable");
  };
  const result = await lifecycle.report(
    async () => ({ s: w.current() }),
    "sale",
    false,
    async () => ({ prove: async () => ({ pending: true }), samePurchase: async () => true }),
  );
  expect(result).toMatchObject({ pending: true });
  expect(w.current().pendingSale).toMatchObject({ signature: "sale", validUntil: null, bytes: null });
  w.chain.blockHeight = height;
  const settle = () =>
    lifecycle.settleReported(
      w.current(),
      async () => ({ pending: true }),
      async () => true,
    );
  expect((await settle()).pendingSale).toMatchObject({ signature: "sale", validUntil: 201n, bytes: null });
  w.clock.height = 201n;
  expect((await settle()).pendingSale).toBeTruthy();
  w.clock.height++;
  expect((await settle()).pendingSale).toBeNull();
  expect(w.outcomes).toEqual(["unknown", "expired"]);
});

it("keeps the token choice through a delayed height read and finalization of a reported sale", async () => {
  const w = await checkout("card");
  const height = w.chain.blockHeight;
  w.chain.blockHeight = async () => {
    throw new Error("height unavailable");
  };
  const pending = async () => ({ pending: true as const });
  const samePurchase = async () => true;
  const result = await w.lifecycle.report(
    async () => ({ s: w.current() }),
    "sale",
    true,
    async () => ({ prove: pending, samePurchase }),
  );
  expect(result).toMatchObject({ pending: true });
  expect(w.current().pendingSale).toMatchObject({ signature: "sale", validUntil: null, forToken: true });
  w.chain.blockHeight = height;
  await w.lifecycle.settleReported(w.current(), pending, samePurchase);
  expect(w.current().pendingSale).toMatchObject({ signature: "sale", validUntil: 201n, forToken: true });
  await w.lifecycle.settleReported(
    w.current(),
    async () => ({ amount: 31_000_000n, slot: 10n }),
    samePurchase,
  );
  expect(w.current()).toMatchObject({
    ended: "sold",
    saleSignature: "sale",
    pendingSale: null,
    depositToken: "FROG",
    rehearsalPending: true,
  });
});

it("rechecks a competing combined quote before sending a signed copy", async () => {
  const w = await combined();
  const accepting = w.accept();
  const s = w.current();
  const issued = s.issuedSwap;
  if (!issued?.sale) throw new Error("missing combined quote");
  expect(
    w.store.issueSaleSwap(s, { ...issued, sale: issued.sale, messageHash: "replacement" }, w.clock.time),
  ).toBe(true);
  expect(await accepting).toMatchObject({ code: "SALE_NOT_ISSUED" });
  expect(w.sent).toEqual([]);
});

it("refuses the same used signature for a combined sale and a report", async () => {
  const w = await combined();
  const signature = transactionSignature(Buffer.from(w.signed, "base64"));
  w.sold("ben", signature);
  expect(await w.accept()).toMatchObject({ code: "SALE_USED" });
  expect(await w.accept()).toMatchObject({ code: "APPROVAL_EXPIRED" });
  expect(
    await w.lifecycle.report(
      async () => ({ s: w.current() }),
      signature,
      false,
      async () => ({
        prove: async () => {
          throw new Error("already used");
        },
        samePurchase: async () => true,
      }),
    ),
  ).toMatchObject({ code: "SALE_USED" });
  expect(w.sent).toEqual([]);
});

it.each(["SALE", "SWAP"])("logs one structural difference and refuses an overpriced %s", async (kind) => {
  const w = kind === "SALE" ? await combined() : await checkout();
  if (kind === "SWAP") await w.issue();
  const signed = await w.overpriced();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => {
    warn.mockRestore();
  });
  const code = "WALLET_CHANGED";
  expect(await w.accept(signed)).toMatchObject({ code });
  expect(w.sent).toEqual([]);
  expect(warn).toHaveBeenCalledTimes(1);
  const summary = (value: string) => ({
    version: 0,
    header: { numSignerAccounts: 1, numReadonlySignerAccounts: 0, numReadonlyNonSignerAccounts: 2 },
    staticKeys: 3,
    tableCount: 0,
    tables: [],
    instructions: [
      {
        program: COMPUTE_BUDGET,
        accounts: 0,
        dataLength: 9,
        budget: { kind: "unitPriceMicroLamports", value },
      },
      { program: MEMO, accounts: 0, dataLength: 1 },
    ],
  });
  expect(JSON.parse(warn.mock.calls[0][0])).toEqual({
    level: "warn",
    msg: "checkout-message-mismatch",
    code,
    session: expect.any(String),
    refused: "the priority fee is above the most Kasor issues",
    issued: summary("1"),
    signed: summary("10000000"),
    keysEqual: true,
    firstKeyDifference: null,
    blockhashEqual: true,
    lookupsEqual: true,
    nonBudgetInstructionsEqual: true,
  });
});

it("records the program and data of what a wallet appended to a session's issue, and not for the proxy", async () => {
  const payer = (await newPlayer()).address;
  const appended = (await newPlayer()).address;
  const wire = (...programs: Address[]) =>
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(payer, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          {
            blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash,
            lastValidBlockHeight: 100n,
          },
          m,
        ),
      (m) =>
        appendTransactionMessageInstructions(
          programs.map((programAddress) => ({ programAddress, data: Uint8Array.of(171, 205) })),
          m,
        ),
      (m) => Buffer.from(getTransactionEncoder().encode(compileTransaction(m))),
    );
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => {
    warn.mockRestore();
  });
  const issued = wire(MEMO).toString("base64");
  const signed = wire(MEMO, appended);
  logMessageMismatch("WALLET_CHANGED", "ana", issued, signed, "an added instruction is not a wallet guard's");
  logMessageMismatch("UNKNOWN_TRANSACTION", { submittedMessageHash: "hash" }, issued, signed);
  const [session, proxy] = warn.mock.calls.map(([line]) => JSON.parse(line));
  expect(session.refused).toBe("an added instruction is not a wallet guard's");
  expect(session.signed.instructions).toEqual([
    { program: MEMO, accounts: 0, dataLength: 2 },
    { program: appended, accounts: 0, dataLength: 2, dataHex: "abcd" },
  ]);
  expect(proxy.signed.instructions[1]).toEqual({ program: "other", accounts: 0, dataLength: 2 });
});

it("keeps the session missing-offer warning independent of the submitted bytes", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => {
    warn.mockRestore();
  });
  logMessageMismatch("SALE_NOT_ISSUED", "ana", undefined, new Uint8Array());
  expect(JSON.parse(warn.mock.calls[0][0])).toEqual({
    level: "warn",
    msg: "checkout-message-mismatch",
    code: "SALE_NOT_ISSUED",
    session: "ana",
    unavailable: "missing-offer",
  });
});

it("logs issued programs but hides an arbitrary signed program on both warning paths", async () => {
  const payer = await newPlayer();
  const trusted = await newPlayer();
  const untrusted = (await newPlayer()).address;
  const wire = (program: typeof trusted.address) =>
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(payer.address, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          {
            blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash,
            lastValidBlockHeight: 100n,
          },
          m,
        ),
      (m) => appendTransactionMessageInstruction({ programAddress: trusted.address }, m),
      (m) => appendTransactionMessageInstruction({ programAddress: program }, m),
      (m) => appendTransactionMessageInstruction({ programAddress: MEMO }, m),
      (m) => Buffer.from(getTransactionEncoder().encode(compileTransaction(m))),
    );
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => {
    warn.mockRestore();
  });
  const signed = wire(untrusted);
  logMessageMismatch("SWAP_NOT_ISSUED", "ana", wire(MEMO).toString("base64"), signed);
  logMessageMismatch("UNKNOWN_TRANSACTION", { submittedMessageHash: "hash" }, undefined, signed);
  expect(warn.mock.calls).toHaveLength(2);
  for (const [i, [line]] of warn.mock.calls.entries()) {
    expect(line).not.toContain(untrusted);
    expect(JSON.parse(line).signed.instructions.map((ix: { program: string }) => ix.program)).toEqual([
      i === 0 ? trusted.address : "other",
      "other",
      MEMO,
    ]);
  }
});
