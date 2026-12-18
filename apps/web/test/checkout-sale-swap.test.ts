import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { KeyPairSigner } from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SaleSwapUnfit } from "@/lib/saleSwap";
import { SwapRefused } from "@/lib/tokenSwap";
import type { SwapAttempt } from "@/server/checkout/issuedTransaction";
import {
  type CheckoutPurchase,
  type CheckoutSwaps,
  createCheckoutSessions,
  type SaleRead,
  type SwapRead,
} from "@/server/checkout/session";
import { openCheckoutStore } from "@/server/checkout/store";
import {
  base64,
  CARD,
  CC_PAYER,
  CORE,
  current,
  FROG,
  ok,
  revealCard,
  SALE_USDC,
  T0,
  unsignedFor,
  VALID_UNTIL,
} from "./helpers/checkout";
import { backup, loadFixture } from "./helpers/recordBackups";
import { newPlayer, signAs } from "./support/packs";

// Ana pulled a Pikachu from a FROG Pack. One approval sells it to Collector Crypt for 31 USDC and swaps that into
// FROG: Kasor builds the transaction, she alone signs it, Kasor sends it and settles it from the finalized chain.
const QUOTE_EXPIRES = T0 / 1000 + 300;
type World = {
  purchases: Map<string, CheckoutPurchase>;
  sales: Map<string, SaleRead>;
  swaps: Map<string, SwapRead | "invalid">;
  attempts: Map<string, SwapAttempt>;
  /** What building the sale-with-swap throws, when it does. */
  unbuildable?: Error;
  /** The newest Purchase that delivered the Card. */
  newest?: string;
  time: number;
  height: bigint;
  sent: string[];
  built: { wallet: string; card: string; mint: string }[];
  swapsIssued: number;
  ids: number;
};

let dir: string;
let w: World;
let ana: KeyPairSigner;
let ben: KeyPairSigner;
let sessions: ReturnType<typeof createCheckoutSessions>;

const swaps = (): CheckoutSwaps => ({
  balance: async () => SALE_USDC,
  issue: async () => {
    w.swapsIssued++;
    return {
      transaction: Buffer.from(unsignedFor(ana, `swap ${w.swapsIssued}`), "base64"),
      validUntil: VALID_UNTIL,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
      feeLamports: 12500,
    };
  },
  issueSale: async (input) => {
    if (w.unbuildable) throw w.unbuildable;
    w.built.push(input);
    return {
      transaction: Buffer.from(unsignedFor(ana, `sale and swap ${w.built.length}`), "base64"),
      validUntil: VALID_UNTIL,
      sale: SALE_USDC,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
      feeLamports: 15000,
      quoteExpiresAt: QUOTE_EXPIRES,
    };
  },
  send: async (bytes) => {
    w.sent.push(base64(bytes));
  },
});

const sessionsWith = (options: { swaps?: CheckoutSwaps; file?: string } = { swaps: swaps() }) =>
  createCheckoutSessions({
    network: "devnet",
    apps: () => [],
    store: openCheckoutStore({ file: join(dir, options.file ?? "checkout.sqlite"), network: "devnet" }),
    now: () => w.time,
    newId: () => (++w.ids).toString(16).padStart(32, "0"),
    purchaseOf: async (id) => w.purchases.get(id),
    purchaseWithCard: async () => w.newest,
    readSale: async (signature) => w.sales.get(signature),
    readSwap: async (signature) => w.swaps.get(signature),
    depositQuote: () => undefined,
    buybackPayers: [CC_PAYER],
    packsOnSale: async () => ["pokemon_25"],
    swaps: options.swaps,
    chain: {
      attempt: async (signature) => w.attempts.get(signature) ?? "unknown",
      blockHeight: async () => w.height,
    },
  });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "checkout-sale-swap-"));
  w = {
    purchases: new Map(),
    sales: new Map(),
    swaps: new Map(),
    attempts: new Map(),
    time: T0,
    height: 900n,
    sent: [],
    built: [],
    swapsIssued: 0,
    ids: 0,
  };
  ana = await newPlayer();
  ben = await newPlayer();
  sessions = sessionsWith();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const read = async (id: string) => sessions.read(await current(sessions, id));
const revealed = (destination: string | null = FROG) =>
  revealCard(sessions, w.purchases, ana.address, destination);
const approvals = new Map<string, string>();
const sellQuote = async (id: string) => {
  const result = await sessions.sellQuote(await current(sessions, id));
  if ("transaction" in result) approvals.set(id, result.approvalId ?? expect.fail("Missing approval ID"));
  return result;
};
const sell = async (id: string, signed: string) =>
  sessions.sendSale(await current(sessions, id), signed, approvals.get(id));
/** Ana's signed sale-with-swap, kept and sent: its signature. */
async function sent(id: string) {
  const signed = await signAs(ana, ok(await sellQuote(id)).transaction);
  const reply = await sell(id, signed);
  expect(reply).toMatchObject({ code: "SALE_SENT" });
  return { signature: ok(reply).session.salePending ?? expect.fail("Expected a pending sale"), signed };
}

/** The finalized transaction as the chain shows it: the Card to the vault, 31 USDC from the buyback, FROG to Ana. */
function landed(signature: string, sale: Partial<SaleRead> = {}, swap: Partial<SwapRead> = {}) {
  w.attempts.set(signature, "landed");
  w.sales.set(signature, {
    failed: false,
    signers: [ana.address],
    instructions: [{ program: CORE, accounts: [CARD, ana.address] }],
    usdcChange: { [CC_PAYER]: -SALE_USDC, "jupiter-pool": SALE_USDC },
    blockTime: T0 / 1000 + 60,
    slot: 700n,
    ...sale,
  });
  w.swaps.set(signature, {
    failed: false,
    signers: [ana.address],
    usdcChange: 0n,
    received: 41_200n,
    decimals: 6,
    blockTime: T0 / 1000 + 60,
    slot: 700n,
    ...swap,
  });
}

describe("Kasor builds the sale and its swap as one transaction", () => {
  it("builds it for Ana's Card and token, and hands it to her to sign with its terms", async () => {
    const { id } = await revealed();
    const reply = await sellQuote(id);
    expect(reply).toHaveProperty("transaction");
    expect(w.built).toEqual([{ wallet: ana.address, card: CARD, mint: FROG }]);
    expect(ok(reply).quote).toEqual({
      inAmount: "31000000",
      outAmount: "41000",
      minOut: "40000",
      validUntil: "1000",
      impact: 0.004,
      feeLamports: 15000,
      validForSecs: 40,
    });
    // Nothing is sold by asking.
    expect(ok(reply).session).toMatchObject({ state: "revealed" });
    expect(ok(reply).session.salePending).toBeUndefined();
  });

  it("builds nothing for a USDC checkout, before the reveal or after the sale", async () => {
    const { id } = await revealed();
    const usdc = await revealed(null);
    expect(await sellQuote(usdc.id)).toMatchObject({ code: "NO_DEPOSIT_TOKEN" });
    const { signature } = await sent(id);
    landed(signature);
    expect(await read(id)).toMatchObject({ state: "sold" });
    expect(await sellQuote(id)).toMatchObject({ code: "SESSION_ENDED" });
    expect(w.built).toHaveLength(1);
  });

  it("answers SALE_SWAP_UNFIT when the two do not share a transaction, or where swaps do not run", async () => {
    const { id } = await revealed();
    w.unbuildable = new SaleSwapUnfit();
    expect(await sellQuote(id)).toMatchObject({ code: "SALE_SWAP_UNFIT" });
    sessions = sessionsWith({ swaps: { ...swaps(), issueSale: undefined }, file: "no-builder.sqlite" });
    const other = await revealed();
    expect(await sellQuote(other.id)).toMatchObject({ code: "SALE_SWAP_UNFIT" });
    sessions = sessionsWith({ file: "no-swaps.sqlite" });
    const off = await revealed();
    expect(await sellQuote(off.id)).toMatchObject({ code: "SALE_SWAP_UNFIT" });
  });

  it("says so when no swap can be built now, which is not the same as not fitting", async () => {
    const { id } = await revealed();
    w.unbuildable = new SwapRefused("No route can take this sale right now.");
    expect(await sellQuote(id)).toMatchObject({
      code: "NO_SWAP",
      error: "No route can take this sale right now.",
    });
  });

  it("builds none for a kept Card that was sold and pulled again in a newer checkout", async () => {
    const { id } = await revealed();
    expect(ok(await sessions.keep(await current(sessions, id))).session).toMatchObject({ state: "kept" });
    w.newest = "p-newer";
    expect(await sellQuote(id)).toMatchObject({ code: "SESSION_ENDED" });
    w.newest = `p-${id}`;
    expect(await sellQuote(id)).toHaveProperty("transaction");
  });
});

describe("Kasor sends only the transaction it built, signed by Ana", () => {
  it("keeps it before sending it, and answers the same bytes again with the same pending sale", async () => {
    const { id } = await revealed();
    const issued = ok(await sellQuote(id)).transaction;
    expect(
      await sessions.sendSale(await current(sessions, id), await signAs(ana, unsignedFor(ana, "another"))),
    ).toMatchObject({
      code: "SALE_NOT_ISSUED",
    });
    expect(await sell(id, await signAs(ben, unsignedFor(ben, "ben")))).toMatchObject({ code: "NOT_SIGNED" });
    expect(await sell(id, issued)).toMatchObject({ code: "NOT_SIGNED" });
    expect(w.sent).toEqual([]);
    const signed = await signAs(ana, issued);
    const reply = await sell(id, signed);
    expect(reply).toMatchObject({ session: { state: "revealed" } });
    expect(ok(reply).session.salePending).toEqual(expect.any(String));
    expect(ok(reply).session).not.toHaveProperty("swapPending");
    expect(w.sent).toEqual([signed]);
    // Asked again: the same pending sale. Only the same bytes ever go out, and nothing new is built.
    expect(await sell(id, signed)).toHaveProperty("code", "SALE_SENT");
    expect(new Set(w.sent)).toEqual(new Set([signed]));
    expect(w.built).toHaveLength(1);
  });

  it("refuses it past its block height, past the minute, and once Collector Crypt's Quote has run out", async () => {
    for (const late of [
      () => (w.height = VALID_UNTIL + 1n),
      () => (w.time += 60_000),
      () => (w.time = QUOTE_EXPIRES * 1000),
    ]) {
      w.time = T0;
      w.height = 900n;
      sessions = sessionsWith({ swaps: swaps(), file: `late-${w.ids}.sqlite` });
      const { id } = await revealed();
      const signed = await signAs(ana, ok(await sellQuote(id)).transaction);
      late();
      expect(await sell(id, signed)).toMatchObject({ code: "APPROVAL_EXPIRED" });
    }
    expect(w.sent).toEqual([]);
  });

  it("refuses a plain swap's route the sale's bytes, and the sale's route a plain swap's", async () => {
    const { id } = await revealed();
    const signed = await signAs(ana, ok(await sellQuote(id)).transaction);
    expect(await sessions.sendSwap(await current(sessions, id), signed)).toMatchObject({ code: "NOT_SOLD" });
    expect(w.sent).toEqual([]);
  });

  it("holds off Keep, a reported sale and a second quote while it is on its way", async () => {
    const { id } = await revealed();
    await sent(id);
    expect(await sessions.keep(await current(sessions, id))).toMatchObject({ code: "SALE_PENDING" });
    expect(await sessions.reportSold(await current(sessions, id), "5".repeat(64))).toMatchObject({
      code: "SALE_PENDING",
    });
    expect(await sellQuote(id)).toMatchObject({ code: "SALE_PENDING" });
  });

  it("blocks Keep while Ana is approving and accepts her original signature", async () => {
    const { id } = await revealed();
    const signed = await signAs(ana, ok(await sellQuote(id)).transaction);
    expect(await sessions.keep(await current(sessions, id))).toMatchObject({ code: "APPROVAL_PENDING" });
    expect(await sessions.reportSold(await current(sessions, id), "5".repeat(64))).toMatchObject({
      code: "APPROVAL_PENDING",
      error: "Another sale approval is open. If your wallet shows no request, try again in 60 seconds.",
    });
    expect(await sell(id, signed)).toMatchObject({ code: "SALE_SENT" });
    expect(w.sent).toEqual([signed]);
  });
});

describe("settling the one transaction from the finalized chain", () => {
  it("ends the checkout sold and swapped by the one signature", async () => {
    const { id } = await revealed();
    const { signature, signed } = await sent(id);
    landed(signature);
    const after = await read(id);
    expect(after).toMatchObject({
      state: "sold",
      sale: { signature, amount: "31000000" },
      swap: { signature, mint: FROG, amount: "41200", decimals: 6 },
    });
    expect(after.salePending).toBeUndefined();
    const sends = w.sent.length;
    // Asked again with the same bytes: the sold checkout, nothing sent.
    expect(await sell(id, signed)).toMatchObject({ session: { state: "sold" } });
    expect(w.sent).toHaveLength(sends);
    // No second swap of a sale that was swapped inside its own transaction.
    expect(await sessions.swapQuote(await current(sessions, id))).toMatchObject({ code: "SWAPPED" });
  });

  it("lets no other checkout claim the same transaction as its sale", async () => {
    const { id } = await revealed();
    const { signature } = await sent(id);
    landed(signature);
    await read(id);
    const other = await revealed();
    expect(await sessions.reportSold(await current(sessions, other.id), signature)).toMatchObject({
      code: "SALE_USED",
    });
  });

  it("sends the same bytes again while the chain has not decided", async () => {
    const { id } = await revealed();
    const { signature, signed } = await sent(id);
    expect(await read(id)).toMatchObject({ state: "revealed", salePending: signature });
    expect(w.sent).toEqual([signed, signed]);
  });

  it.each(["refused", "expired"] as const)(
    "forgets one the chain %s: Ana still holds the Card and can choose again",
    async (outcome) => {
      const { id } = await revealed();
      const { signature } = await sent(id);
      w.attempts.set(signature, outcome);
      const after = await read(id);
      expect(after).toMatchObject({ state: "revealed" });
      expect(after.salePending).toBeUndefined();
      expect(await sellQuote(id)).toHaveProperty("transaction");
      await sessions.cancelApproval(await current(sessions, id), approvals.get(id));
      expect(ok(await sessions.keep(await current(sessions, id))).session).toMatchObject({ state: "kept" });
    },
  );

  it("treats a finalized failure as nothing having happened", async () => {
    const { id } = await revealed();
    const { signature } = await sent(id);
    landed(signature, { failed: true }, { failed: true });
    const after = await read(id);
    expect(after).toMatchObject({ state: "revealed" });
    expect(after.salePending).toBeUndefined();
    expect(after).not.toHaveProperty("swapUnverified");
  });

  it("waits while the finalized transaction cannot be read yet", async () => {
    const { id } = await revealed();
    const { signature } = await sent(id);
    w.attempts.set(signature, "landed");
    expect(await read(id)).toMatchObject({ state: "revealed", salePending: signature });
  });

  it("holds one that landed but cannot be proven, and lets the Card go no other way", async () => {
    const cases: [string, Partial<SaleRead>, Partial<SwapRead> | "invalid"][] = [
      ["not signed by Ana", { signers: [CC_PAYER] }, {}],
      ["moves another Card", { instructions: [{ program: CORE, accounts: ["other", ana.address] }] }, {}],
      ["the buyback paid less", { usdcChange: { [CC_PAYER]: -SALE_USDC + 1n } }, {}],
      ["paid by a stranger", { usdcChange: { stranger: -SALE_USDC } }, {}],
      ["spent Ana's own USDC too", {}, { usdcChange: -5_000_000n }],
      ["left USDC unswapped", {}, { usdcChange: 1n }],
      ["paid less than the least", {}, { received: 39_999n }],
      ["inconsistent balances", {}, "invalid"],
    ];
    for (const [what, sale, swap] of cases) {
      sessions = sessionsWith({ swaps: swaps(), file: `${what.replaceAll(" ", "-")}.sqlite` });
      const { id } = await revealed();
      const { signature } = await sent(id);
      landed(signature, sale, swap === "invalid" ? {} : swap);
      if (swap === "invalid") w.swaps.set(signature, "invalid");
      const after = await read(id);
      expect(after, what).toMatchObject({ state: "revealed", swapUnverified: true });
      expect(after.sale, what).toBeUndefined();
      expect(await sellQuote(id), what).toMatchObject({ code: "SWAP_UNVERIFIED" });
      expect(await sessions.keep(await current(sessions, id)), what).toMatchObject({
        code: "SWAP_UNVERIFIED",
      });
      expect((await sessions.reportSold(await current(sessions, id), "7".repeat(64))).code, what).toBe(
        "SWAP_UNVERIFIED",
      );
    }
  });

  it("reopens the Record file while the first wallet sheet is still open", async () => {
    const { id } = await revealed();
    const first = ok(await sellQuote(id));
    sessions = sessionsWith();
    const session = await read(id);
    expect(session.approval).toEqual({ kind: "sale", seconds: 60, asOf: T0 });
    expect(JSON.stringify(session)).not.toContain(first.approvalId);
    expect(await sellQuote(id)).toMatchObject({ code: "APPROVAL_PENDING" });
    expect(await sell(id, await signAs(ana, first.transaction))).toMatchObject({ code: "SALE_SENT" });
    expect(w.built).toHaveLength(1);
  });
  it("recovers an unanswered send across a restart", async () => {
    const { id } = await revealed();
    const { signature } = await sent(id);
    sessions = sessionsWith();
    landed(signature);
    expect(await read(id)).toMatchObject({ state: "sold", swap: { signature } });
  });
});

describe("the two-approval sale still runs beside it", () => {
  it("sells by Collector Crypt's own transaction after a built one was left unsigned", async () => {
    const { id } = await revealed();
    await sellQuote(id);
    const signature = "3".repeat(64);
    w.sales.set(signature, {
      failed: false,
      signers: [CC_PAYER, ana.address],
      instructions: [{ program: CORE, accounts: [CARD, ana.address] }],
      usdcChange: { [ana.address]: SALE_USDC, [CC_PAYER]: -SALE_USDC },
      blockTime: T0 / 1000 + 60,
      slot: 700n,
    });
    expect(ok(await sessions.reportSold(await current(sessions, id), signature, true)).session).toMatchObject(
      {
        state: "sold",
      },
    );
    expect(await sessions.swapQuote(await current(sessions, id))).toHaveProperty("transaction");
  });
});

describe("a version 3 checkout file", () => {
  it("moves to version 4 in place, after a copy, and then takes one signature as sale and swap", async () => {
    const file = join(dir, "v3.sqlite");
    loadFixture(file, "checkout-v3");
    sessions = sessionsWith({ swaps: swaps(), file: "v3.sqlite" });
    backup(file, 3);
    const { id } = await revealed();
    const { signature } = await sent(id);
    landed(signature);
    expect(await read(id)).toMatchObject({ state: "sold", swap: { signature } });
    const after = new DatabaseSync(file);
    expect(after.prepare("PRAGMA user_version").get()).toEqual({ user_version: 8 });
    expect(after.prepare("SELECT role FROM chain_signatures WHERE signature = ?").all(signature)).toEqual([
      { role: "sale" },
    ]);
    after.close();
  });
});

it("is refused by a file from a newer version", () => {
  const file = join(dir, "v9.sqlite");
  openCheckoutStore({ file, network: "devnet" }).close();
  const db = new DatabaseSync(file);
  db.exec("PRAGMA user_version = 9;");
  db.close();
  expect(() => openCheckoutStore({ file, network: "devnet" })).toThrow("schema 9; this build reads 8");
});

it("sells a kept Card when the signed sale and swap still match its purchase", async () => {
  const { id } = await revealed();
  ok(await sessions.keep(await current(sessions, id)));
  const { signature } = await sent(id);
  landed(signature);
  expect(await read(id)).toMatchObject({ state: "sold", sale: { signature }, swap: { signature } });
});
