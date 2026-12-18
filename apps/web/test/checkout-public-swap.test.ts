import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getBase58Decoder, type KeyPairSigner } from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { soldSale, soldWords } from "@/lib/checkout/soldSale";
import { journeyScreen } from "@/lib/checkoutRun/journey";
import { type SwapAttempt, settleAttempt } from "@/server/checkout/issuedTransaction";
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
import { newPlayer, signAs } from "./support/packs";

let sales = 0;
/** Each checkout's own sale: one transaction ends one checkout only. */
const nextSale = () => getBase58Decoder().decode(new Uint8Array(64).fill(++sales));

type World = {
  purchases: Map<string, CheckoutPurchase>;
  sales: Map<string, SaleRead>;
  swaps: Map<string, SwapRead | "invalid">;
  /** Kasor sells no Pack for the token: its creator can still mint or freeze it. */
  time: number;
  height: bigint;
  attempts: Map<string, SwapAttempt>;
  /** What `getSignatureStatuses` answers for each signature, for checkouts that settle through the SDK's attempt rule. */
  statuses: Map<string, { confirmationStatus: string | null; err: unknown }>;
  finalizedHeight: bigint;
  sent: string[];
  issued: { wallet: string; mint: string; usdc: bigint }[];
  ids: number;
  /** The Packs on sale for FROG now. */
  offered: string[];
};

let dir: string;
let w: World;
let ana: KeyPairSigner;
let ben: KeyPairSigner;
let sessions: ReturnType<typeof createCheckoutSessions>;

const swaps = (): CheckoutSwaps => ({
  balance: async () => SALE_USDC,
  issue: async (input) => {
    w.issued.push(input);
    return {
      transaction: Buffer.from(unsignedFor(ana, `swap ${w.issued.length}`), "base64"),
      validUntil: VALID_UNTIL,
      outAmount: 41_000n,
      minOut: 40_000n,
      impact: 0.004,
      feeLamports: 12500,
    };
  },
  send: async (bytes) => {
    w.sent.push(base64(bytes));
  },
});

const sessionsWith = (options: {
  swaps?: CheckoutSwaps;
  file?: string;
  network?: "devnet" | "mainnet";
  /** Settle each swap by `settleAttempt` over `w.statuses`, as the server does, instead of a stated outcome. */
  bySdkRule?: boolean;
}) =>
  createCheckoutSessions({
    network: options.network ?? "devnet",
    apps: () => [],
    store: openCheckoutStore({
      file: join(dir, options.file ?? "checkout.sqlite"),
      network: options.network ?? "devnet",
    }),
    now: () => w.time,
    newId: () => (++w.ids).toString(16).padStart(32, "0"),
    purchaseOf: async (id) => w.purchases.get(id),
    purchaseWithCard: async () => undefined,
    readSale: async (signature) => w.sales.get(signature),
    readSwap: async (signature) => w.swaps.get(signature),
    depositQuote: () => undefined,
    buybackPayers: [CC_PAYER],
    packsOnSale: async () => w.offered,
    swaps: options.swaps,
    chain: {
      attempt: async (signature, until) =>
        options.bySdkRule
          ? settleAttempt(signature, until, {
              status: async (sig) => w.statuses.get(sig) ?? null,
              finalizedHeight: async () => w.finalizedHeight,
            })
          : (w.attempts.get(signature) ?? "unknown"),
      blockHeight: async () => w.height,
    },
  });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "checkout-swap-"));
  w = {
    purchases: new Map(),
    sales: new Map(),
    swaps: new Map(),
    time: T0,
    height: 900n,
    attempts: new Map(),
    statuses: new Map(),
    finalizedHeight: 900n,
    sent: [],
    issued: [],
    ids: 0,
    offered: ["pokemon_25"],
  };
  ana = await newPlayer();
  ben = await newPlayer();
  sessions = sessionsWith({ swaps: swaps() });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const read = async (id: string) => sessions.read(await current(sessions, id));
/** Ana's checkout for FROG, her Card sold for 31 USDC in slot 700. */
async function sold(on = sessions, destination: string | null = FROG) {
  const wallet = ana.address;
  const { id } = await revealCard(on, w.purchases, wallet, destination);
  const sale = nextSale();
  w.sales.set(sale, {
    failed: false,
    signers: [CC_PAYER, wallet],
    instructions: [{ program: CORE, accounts: [CARD, wallet] }],
    usdcChange: { [wallet]: SALE_USDC, [CC_PAYER]: -SALE_USDC },
    blockTime: T0 / 1000 + 60,
    slot: 700n,
  });

  expect(await on.reportSold(await current(on, id), sale)).toMatchObject({ session: { state: "sold" } });
  return { id };
}
const approvals = new Map<string, string>();
const quote = async (id: string) => {
  const result = await sessions.swapQuote(await current(sessions, id));
  if ("transaction" in result) approvals.set(id, result.approvalId ?? expect.fail("Missing approval ID"));
  return result;
};
const send = async (id: string, signed: string) =>
  sessions.sendSwap(await current(sessions, id), signed, approvals.get(id));
/** The swap's proof as the chain would show it: exactly the sale spent, FROG received, after the sale. */
const proof = (over: Partial<SwapRead> = {}): SwapRead => ({
  failed: false,
  signers: [ana.address],
  usdcChange: -SALE_USDC,
  received: 41_200n,
  decimals: 6,
  blockTime: T0 / 1000 + 120,
  slot: 760n,
  ...over,
});

async function signedQuote(id: string) {
  return signAs(ana, ok(await quote(id)).transaction);
}
async function sent(id: string) {
  const signed = await signedQuote(id);
  const reply = await send(id, signed);
  expect(reply).toHaveProperty("code", "SWAP_SENT");
  const view = ok(reply).session;
  if (!("swapPending" in view) || !view.swapPending) expect.fail("Expected a pending swap");
  return view.swapPending;
}

describe("Kasor issues the swap of Ana's whole sale into FROG", () => {
  it("quotes exactly the sale's USDC for Ana's wallet, and hands her the transaction to sign", async () => {
    const { id } = await sold();
    const reply = await quote(id);
    expect(reply).toHaveProperty("transaction");
    expect(w.issued).toEqual([{ wallet: ana.address, mint: FROG, usdc: SALE_USDC }]);
    expect(ok(reply).quote).toEqual({
      inAmount: "31000000",
      outAmount: "41000",
      minOut: "40000",
      validUntil: "1000",
      impact: 0.004,
      feeLamports: 12500,
      // 100 blocks are left on the quote's blockhash, about 0.4 s each.
      validForSecs: 40,
    });
    expect(typeof ok(reply).transaction).toBe("string");
  });

  it("issues nothing before the sale, for a USDC checkout, or where swaps are off", async () => {
    const usdc = await sold(sessions, null);
    expect(await quote(usdc.id)).toMatchObject({ code: "NO_DEPOSIT_TOKEN" });
    const off = sessionsWith({ file: "off.sqlite" });
    const there = await sold(off);

    const reply = await off.swapQuote(await current(off, there.id));
    expect(reply).toMatchObject({ code: "SWAPS_OFF" });
    expect(w.issued).toEqual([]);
  });

  it("asks only the route whether the sale can be swapped: no Pack on sale for the token changes nothing", async () => {
    const { id } = await sold();
    w.offered = [];
    expect(await quote(id)).toHaveProperty("transaction");
    expect(w.issued).toEqual([{ wallet: ana.address, mint: FROG, usdc: SALE_USDC }]);
  });

  it("sends only the issued transaction, signed by Ana, and keeps it before sending it", async () => {
    const { id } = await sold();
    const issued = ok(await quote(id)).transaction;
    expect(
      await sessions.sendSwap(
        await current(sessions, id),
        await signAs(ana, unsignedFor(ana, "another swap")),
      ),
    ).toMatchObject({
      code: "SWAP_NOT_ISSUED",
    });
    expect(await send(id, await signAs(ben, unsignedFor(ben)))).toMatchObject({ code: "NOT_SIGNED" });
    expect(await send(id, issued)).toMatchObject({ code: "NOT_SIGNED" });
    expect(w.sent).toEqual([]);

    const signed = await signAs(ana, issued);
    const reply = await send(id, signed);
    expect(reply).toMatchObject({ session: { swapPending: expect.any(String) } });
    expect(w.sent).toEqual([signed]);
    // The same bytes again answer the same pending swap, and a new quote waits until it is decided.
    expect(await send(id, signed)).toHaveProperty("code", "SWAP_SENT");
    expect(await quote(id)).toMatchObject({ code: "SWAP_PENDING" });
  });

  it("refuses a signed swap past its last valid block height", async () => {
    const { id } = await sold();
    const issued = ok(await quote(id)).transaction;
    w.height = VALID_UNTIL + 1n;
    expect(await send(id, await signAs(ana, issued))).toMatchObject({ code: "APPROVAL_EXPIRED" });
    expect(w.sent).toEqual([]);
  });
});

describe("settling the swap from the finalized chain", () => {
  it("records what Ana received once the swap is finalized and proven", async () => {
    const { id } = await sold();
    const signature = await sent(id);
    w.attempts.set(signature, "landed");
    w.swaps.set(signature, proof());
    expect(await read(id)).toMatchObject({
      state: "sold",
      sale: { amount: "31000000" },
      swap: { signature, mint: FROG, amount: "41200", decimals: 6 },
    });
    expect(await read(id)).not.toHaveProperty("swapPending");
  });

  it("sends the same bytes again while the chain has not decided, and keeps the swap pending", async () => {
    const { id } = await sold();
    await sent(id);
    await read(id);
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]).toBe(w.sent[0]);
    expect(await read(id)).toHaveProperty("swapPending");
  });

  it("recovers an unanswered swap across restarts without issuing a second conversion", async () => {
    const { id } = await sold();
    const signature = await sent(id);
    const sale = (await read(id)).sale;
    sessions = sessionsWith({ swaps: swaps() });
    expect(await read(id)).toMatchObject({ sale, swapPending: signature });
    expect(await quote(id)).toMatchObject({ code: "SWAP_PENDING" });
    expect(w.issued).toHaveLength(1);
    expect(new Set(w.sent).size).toBe(1);

    w.attempts.set(signature, "landed");
    w.swaps.set(signature, proof());
    const receipt = { sale, swap: { signature, mint: FROG, amount: "41200", decimals: 6 } };
    expect(await read(id)).toMatchObject(receipt);
    sessions = sessionsWith({ swaps: swaps() });
    expect(await read(id)).toMatchObject(receipt);
    expect(await quote(id)).toMatchObject({ code: "SWAPPED" });
    expect(w.issued).toHaveLength(1);
    expect(new Set(w.sent).size).toBe(1);
  });

  it("forgets a swap the chain refused or let expire, keeps the sale, and quotes afresh", async () => {
    for (const outcome of ["refused", "expired"] as const) {
      sessions = sessionsWith({ swaps: swaps(), file: `${outcome}.sqlite` });
      const { id } = await sold();
      const signature = await sent(id);
      w.attempts.set(signature, outcome);
      const after = await read(id);
      expect(after, outcome).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
      expect(after, outcome).not.toHaveProperty("swapPending");
      expect(await quote(id), outcome).toHaveProperty("transaction");
    }
  });

  it("holds a swap that landed but cannot be proven, and offers no other", async () => {
    const cases: [string, Partial<SwapRead>][] = [
      ["failed on chain", { failed: true }],
      ["received a different mint", { received: 0n }],
      ["spent less than the sale", { usdcChange: -SALE_USDC + 1n }],
      ["spent more than the sale", { usdcChange: -SALE_USDC - 1n }],
      ["paid less than the quote's least", { received: 39_999n }],
      ["landed before the sale", { slot: 700n }],
      ["signed by another wallet", { signers: [CC_PAYER] }],
    ];
    for (const [what, over] of cases) {
      const file = `${what.replaceAll(" ", "-")}.sqlite`;
      sessions = sessionsWith({ swaps: swaps(), file });
      const { id } = await sold();
      const signature = await sent(id);
      w.attempts.set(signature, "landed");
      w.swaps.set(signature, proof(over));
      const after = await read(id);
      expect(after, what).toMatchObject({ swapUnverified: true });
      expect(after.swap, what).toBeUndefined();
      expect(await quote(id), what).toMatchObject({ code: "SWAP_UNVERIFIED" });
    }
  });

  it("waits while a finalized swap's transaction cannot be read yet", async () => {
    const { id } = await sold();
    const signature = await sent(id);
    w.attempts.set(signature, "landed");
    expect(await read(id)).toMatchObject({ swapPending: signature });
  });

  it("keeps Ana's choice of USDC: Your Cards stops listing it, and the swap can still be asked for later", async () => {
    const { id } = await sold();

    const keepUsdc = async () => sessions.keepUsdc(await current(sessions, id));
    const listed = async () => ok(await sessions.ofWallet(ana.address)).sessions.map((x) => x.id);
    expect(await listed()).toEqual([id]);
    expect(await keepUsdc()).toMatchObject({ session: { state: "sold", usdcKept: true } });
    expect(await read(id)).toMatchObject({ usdcKept: true });
    expect(await listed()).toEqual([]);
    expect(await quote(id)).toHaveProperty("transaction");
  });

  it("takes Keep USDC only after the sale, and not once the sale is swapped", async () => {
    const { id } = await sold();
    const signature = await sent(id);
    w.swaps.set(signature, proof());
    w.attempts.set(signature, "landed");
    await read(id);

    const after = await sessions.keepUsdc(await current(sessions, id));
    expect(after).toMatchObject({ code: "SWAPPED" });
  });
});

it("keeps the sale and issues no transaction if the Player has already spent part of its USDC", async () => {
  sessions = sessionsWith({ swaps: { ...swaps(), balance: async () => SALE_USDC - 1n } });
  const { id } = await sold();
  expect(await quote(id)).toMatchObject({ code: "SALE_FUNDS_SHORT" });
  expect(w.issued).toHaveLength(0);
  expect((await read(id)).state).toBe("sold");
});
it("limits the swap quote to a minute even with a later block expiry", async () => {
  const { id } = await sold();
  w.height = 500n;
  expect(ok(await quote(id)).quote?.validForSecs).toBe(60);
});

it("rechecks funds after wallet approval before sending a conversion", async () => {
  let balance = SALE_USDC;
  sessions = sessionsWith({ swaps: { ...swaps(), balance: async () => balance } });
  const { id } = await sold();
  const signed = await signedQuote(id);
  balance -= 1n;
  expect(await send(id, signed)).toMatchObject({ code: "SALE_FUNDS_SHORT" });
  expect(w.sent).toEqual([]);
  expect(await read(id)).toMatchObject({ state: "sold" });
  balance = SALE_USDC;
  expect(await quote(id)).toHaveProperty("transaction");
});

it("never renews an expired quote by spending a minute building the transaction", async () => {
  const live = swaps();
  sessions = sessionsWith({
    swaps: {
      ...live,
      issue: async (input) => {
        const reply = await live.issue(input);
        w.time += 60_000;
        return reply;
      },
    },
  });
  const { id } = await sold();
  expect(await quote(id)).toMatchObject({ code: "SWAP_EXPIRED" });
  expect(w.sent).toEqual([]);
  expect(await read(id)).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
});

it("refuses to replay a conversion from a different checkout, even for equal proceeds", async () => {
  const first = await sold();
  const signature = await sent(first.id);
  w.attempts.set(signature, "landed");
  w.swaps.set(signature, proof());
  expect(await read(first.id)).toHaveProperty("swap");
  const second = await sold();
  // Model Jupiter handing back the same message and blockhash for the same amount and wallet.
  w.issued.length = 0;
  const signed = await signedQuote(second.id);
  expect(await send(second.id, signed)).toMatchObject({ code: "SWAP_USED" });
  expect((await read(second.id)).swap).toBeUndefined();
  expect(w.sent).toHaveLength(1);
});

it("will not issue or relay a devnet checkout on a different network after restart", async () => {
  const { id } = await sold();
  await signedQuote(id);
  expect(() => sessionsWith({ swaps: swaps(), network: "mainnet" })).toThrow(
    new Error("The checkout file holds devnet rows; this server is mainnet"),
  );
  expect(w.sent).toEqual([]);
  sessions = sessionsWith({ swaps: swaps() });
  expect(await read(id)).toMatchObject({ state: "sold", sale: { amount: "31000000" } });
});

it("stops retries when a landed swap has contradictory finalized token balances", async () => {
  const { id } = await sold();
  const signature = await sent(id);
  w.attempts.set(signature, "landed");
  w.swaps.set(signature, "invalid");
  expect(await read(id)).toMatchObject({ swapUnverified: true, sale: { amount: "31000000" } });
  expect(await quote(id)).toMatchObject({ code: "SWAP_UNVERIFIED" });
  expect(w.sent).toHaveLength(1);
});

it("rechecks proceeds at submission and retries only the conversion", async () => {
  let balance = SALE_USDC;
  sessions = sessionsWith({ swaps: { ...swaps(), balance: async () => balance } });
  const { id } = await sold();
  const first = await quote(id);
  const signed = await signAs(ana, ok(first).transaction);
  balance--;
  expect(await send(id, signed)).toMatchObject({ code: "SALE_FUNDS_SHORT" });
  expect(w.sent).toEqual([]);
  expect((await read(id)).state).toBe("sold");
  balance = SALE_USDC;
  const retry = await quote(id);
  expect(await sessions.sendSwap(await current(sessions, id), signed, ok(first).approvalId)).toMatchObject({
    code: "APPROVAL_EXPIRED",
  });
  const replacement = await signAs(ana, ok(retry).transaction);
  expect(await send(id, replacement)).toHaveProperty("code", "SWAP_SENT");
  expect(w.sent).toEqual([replacement]);
  expect(w.issued).toEqual(Array(2).fill({ wallet: ana.address, mint: FROG, usdc: SALE_USDC }));
});

describe("a swap that fails or cannot be confirmed, judged by the SDK's attempt rule", () => {
  /** What Ana's sold screen says, having pressed Sell for FROG. */
  async function screen(id: string) {
    const journey = journeyScreen({ session: await read(id), holdsSecret: true, swapsLive: true });
    const sale = soldSale({ journey, chosen: "token", token: { mint: FROG, symbol: "FROG" } });
    return sale && soldWords(sale);
  }
  const WAITS = "Your USDC is in your wallet. The swap into FROG waits for you.";
  const finalized = (err: unknown = null) => ({ confirmationStatus: "finalized", err });

  it("says Ana holds the sale's USDC once the chain refuses the swap, and only then swaps again", async () => {
    sessions = sessionsWith({ swaps: swaps(), bySdkRule: true });
    const { id } = await sold();
    const signature = await sent(id);
    w.statuses.set(signature, finalized({ InstructionError: [3, { Custom: 6001 }] }));
    expect(await screen(id)).toEqual({ headline: { usdc: "31.00 USDC" }, under: WAITS });
    expect(await quote(id)).toHaveProperty("transaction");
    expect(w.issued).toHaveLength(2);
  });

  it("says the same once the swap's blockhash has expired unseen, and not one block before", async () => {
    sessions = sessionsWith({ swaps: swaps(), bySdkRule: true });
    const { id } = await sold();
    const signature = await sent(id);
    w.finalizedHeight = VALID_UNTIL;
    expect(await screen(id)).toEqual({ headline: { usdc: "31.00 USDC" }, under: "On its way into FROG." });
    expect(await quote(id)).toMatchObject({ code: "SWAP_PENDING" });
    w.finalizedHeight = VALID_UNTIL + 1n;
    expect(await screen(id)).toEqual({ headline: { usdc: "31.00 USDC" }, under: WAITS });
    expect(w.statuses.has(signature)).toBe(false);
  });

  it("sends the same signed swap again while the chain has seen it but not finalized it: never a second payment", async () => {
    sessions = sessionsWith({ swaps: swaps(), bySdkRule: true });
    const { id } = await sold();
    const signature = await sent(id);
    for (const seen of ["processed", "confirmed"]) {
      w.statuses.set(signature, { confirmationStatus: seen, err: null });
      w.finalizedHeight = VALID_UNTIL + 50n;
      expect(await screen(id), seen).toEqual({
        headline: { usdc: "31.00 USDC" },
        under: "On its way into FROG.",
      });
      expect(await quote(id), seen).toMatchObject({ code: "SWAP_PENDING" });
    }
    expect(w.issued).toHaveLength(1);
    expect(new Set(w.sent)).toEqual(new Set([w.sent[0]]));
  });

  it("shows no payout amount for a swap that landed but cannot be proven, and offers no other", async () => {
    sessions = sessionsWith({ swaps: swaps(), bySdkRule: true });
    const { id } = await sold();
    const signature = await sent(id);
    w.statuses.set(signature, finalized());
    w.swaps.set(signature, proof({ received: 39_999n }));
    expect(await screen(id)).toEqual({
      under:
        "The swap into FROG could not be confirmed. Check your wallet; no other swap is made for this sale.",
    });
    expect(await quote(id)).toMatchObject({ code: "SWAP_UNVERIFIED" });
    expect(w.issued).toHaveLength(1);
  });
});

it("protects a swap from a second tab and Keep USDC until its owner cancels", async () => {
  const { id } = await sold();
  const first = ok(await quote(id));
  expect(await quote(id)).toMatchObject({ code: "APPROVAL_PENDING" });
  const keep = async () => sessions.keepUsdc(await current(sessions, id));
  expect(await keep()).toMatchObject({ code: "APPROVAL_PENDING" });
  const signed = await signAs(ana, first.transaction);
  expect(await sessions.sendSwap(await current(sessions, id), signed, "wrong")).toMatchObject({
    code: "SWAP_NOT_ISSUED",
  });
  await sessions.cancelApproval(await current(sessions, id), first.approvalId);
  expect(await keep()).toMatchObject({ session: { usdcKept: true } });
  expect(await sessions.sendSwap(await current(sessions, id), signed, first.approvalId)).toMatchObject({
    code: "APPROVAL_EXPIRED",
  });
});

it("records Keep USDC only after pending ends and retains the unresolved swap", async () => {
  const { id } = await sold();
  const signature = await sent(id);
  const keep = async () => sessions.keepUsdc(await current(sessions, id));
  expect(await keep()).toMatchObject({ code: "SWAP_PENDING" });
  w.attempts.set(signature, "landed");
  w.swaps.set(signature, proof({ received: 1n }));
  const expected = { usdcKept: true, swapUnverified: true };
  expect(await keep()).toMatchObject({ session: expected });
  expect(await read(id)).toMatchObject(expected);
  expect(await quote(id)).toMatchObject({ code: "SWAP_UNVERIFIED" });
});

it.each(["approval", "pending", "unverified"])(
  "answers Keep for the sold Card before the separate swap (%s)",
  async (stage) => {
    const { id } = await sold();
    if (stage === "approval") ok(await quote(id));
    else {
      const signature = await sent(id);
      if (stage === "unverified") {
        w.attempts.set(signature, "landed");
        w.swaps.set(signature, proof({ received: 1n }));
      }
    }
    expect(await sessions.keep(await current(sessions, id))).toMatchObject({
      code: "SESSION_ENDED",
      error: "This checkout has ended.",
    });
  },
);
